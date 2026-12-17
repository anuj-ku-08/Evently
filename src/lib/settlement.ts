import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { FIELD_LIMITS } from '../types/evently';
import type {
  BookingItem,
  EventItem,
  PaymentGateway,
  UserProfile,
} from '../types/evently';
import type { IssuedTicketToken } from './api';

export interface SettlementEventContext {
  id: string;
  title: string;
  date: string;
  venue: string;
  category: string;
  organizerId: string;
}

export interface PendingCashfreeContext {
  userId: string;
  bookingId: string;
  orderId: string;
  totalAmount: number;
  currency: string;
  verifiedItems: BookingItem[];
  event: SettlementEventContext;
  createdAtMs: number;
}

const PENDING_CF_PREFIX = 'evently_cf_pending:';
const PENDING_TTL_MS = 2 * 60 * 60 * 1000;
const inFlightOrders = new Set<string>();

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.slice(0, 120) || `ord_${Date.now()}`;
}

export function buildDeterministicBookingId(orderId: string): string {
  return `bkg_${sanitizeFirestoreId(orderId)}`.slice(0, 128);
}

export function savePendingCashfreeOrder(ctx: Omit<PendingCashfreeContext, 'createdAtMs'>): void {
  const payload: PendingCashfreeContext = { ...ctx, createdAtMs: Date.now() };
  const serialized = JSON.stringify(payload);
  const key = `${PENDING_CF_PREFIX}${ctx.orderId}`;
  try {
    sessionStorage.setItem(key, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  try {
    localStorage.setItem(key, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function readPendingCashfreeOrder(orderId: string): PendingCashfreeContext | null {
  const key = `${PENDING_CF_PREFIX}${orderId}`;
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(key) || localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as PendingCashfreeContext;
    if (!parsed?.orderId || !parsed?.bookingId || !parsed?.event?.id || !Array.isArray(parsed.verifiedItems)) {
      return null;
    }
    if (Date.now() - Number(parsed.createdAtMs || 0) > PENDING_TTL_MS) {
      clearPendingCashfreeOrder(orderId);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingCashfreeOrder(orderId: string): void {
  const key = `${PENDING_CF_PREFIX}${orderId}`;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export async function findExistingBookingByOrderId(userId: string, orderId: string): Promise<string | null> {
  const q = query(
    collection(db, 'bookings'),
    where('userId', '==', userId),
    where('razorpayOrderId', '==', orderId),
    limit(1)
  );
  const snap = await getDocs(q);
  return snap.empty ? null : snap.docs[0].id;
}

export interface SettleVerifiedBookingParams {
  bookingId: string;
  gateway: PaymentGateway;
  orderId: string;
  paymentId: string;
  signature: string;
  totalAmount: number;
  currency: string;
  verifiedItems: BookingItem[];
  issuedTickets: IssuedTicketToken[];
  event: SettlementEventContext;
  userId: string;
  profile: Pick<UserProfile, 'name' | 'email' | 'phone' | 'organization'>;
}

export async function settleVerifiedBooking(
  params: SettleVerifiedBookingParams
): Promise<{ bookingId: string; alreadySettled: boolean }> {
  const lockKey = `${params.userId}:${params.orderId}`;
  if (inFlightOrders.has(lockKey)) {
    const existingId = await findExistingBookingByOrderId(params.userId, params.orderId);
    if (existingId) {
      return { bookingId: existingId, alreadySettled: true };
    }
  }

  inFlightOrders.add(lockKey);
  try {
    // Idempotency guard: avoid duplicate writes or double-counting tier inventory
    const existingId = await findExistingBookingByOrderId(params.userId, params.orderId);
    if (existingId) {
      return { bookingId: existingId, alreadySettled: true };
    }

    const safeEventTitle = (params.event.title?.trim() || 'Evently Pass').slice(0, FIELD_LIMITS.TITLE_MAX);
    const safeAttendeeNameRaw = (params.profile.name?.trim() || 'Member').slice(0, FIELD_LIMITS.NAME_MAX);
    const safeAttendeeName = safeAttendeeNameRaw.length >= 2 ? safeAttendeeNameRaw : 'Member';
    const safeAttendeeEmailRaw = (params.profile.email?.trim() || 'member@evently.app').slice(0, 160);
    const safeAttendeeEmail = safeAttendeeEmailRaw.length >= 3 ? safeAttendeeEmailRaw : 'member@evently.app';
    const safeEventDate = (params.event.date?.trim() || '2026-01-01').slice(0, 40);
    const safeEventVenueRaw = (params.event.venue?.trim() || 'Event Venue').slice(0, FIELD_LIMITS.VENUE_MAX);
    const safeEventVenue = safeEventVenueRaw.length >= 2 ? safeEventVenueRaw : 'Event Venue';

    try {
      await runTransaction(db, async (tx) => {
        const eventRef = doc(db, 'events', params.event.id);
        const eventSnap = await tx.get(eventRef);
        if (!eventSnap.exists()) throw new Error('Event is no longer available.');

        const liveEvent = eventSnap.data() as EventItem;
        const updatedTiers = liveEvent.ticketTiers.map((tier) => {
          const match = params.verifiedItems.find((vi) => vi.tierId === tier.id);
          if (!match) return tier;
          if (tier.soldCount + match.quantity > tier.capacity) {
            throw new Error(`Insufficient remaining inventory for ${tier.name}.`);
          }
          return { ...tier, soldCount: tier.soldCount + match.quantity };
        });

        tx.update(eventRef, {
          ticketTiers: updatedTiers,
          updatedAt: serverTimestamp(),
        });

        tx.set(doc(db, 'bookings', params.bookingId), {
          userId: params.userId,
          organizerId: params.event.organizerId,
          eventId: params.event.id,
          eventTitle: safeEventTitle,
          attendeeName: safeAttendeeName,
          attendeeEmail: safeAttendeeEmail,
          items: params.verifiedItems,
          totalAmount: params.totalAmount,
          currency: params.currency,
          gateway: params.gateway,
          razorpayOrderId: params.orderId.slice(0, 128),
          razorpayPaymentId: params.paymentId.slice(0, 128),
          razorpaySignature: params.signature.slice(0, 256),
          status: 'CONFIRMED',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        for (const issued of params.issuedTickets) {
          tx.set(doc(db, 'tickets', issued.ticketId), {
            bookingId: params.bookingId,
            eventId: params.event.id,
            eventTitle: safeEventTitle,
            eventDate: safeEventDate,
            eventVenue: safeEventVenue,
            organizerId: params.event.organizerId,
            userId: params.userId,
            attendeeName: safeAttendeeName,
            tierId: issued.tierId.slice(0, 64),
            tierName: issued.tierName.slice(0, 64),
            qrCodeToken: issued.qrCodeToken,
            isUsed: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const leadId = `lead_${params.bookingId}`;
        tx.set(doc(db, 'leads', leadId), {
          userId: params.userId,
          organizerId: params.event.organizerId,
          name: safeAttendeeName,
          email: safeAttendeeEmail,
          ...(params.profile.phone?.trim()
            ? { phone: params.profile.phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) }
            : {}),
          ...(params.profile.organization?.trim()
            ? { organization: params.profile.organization.trim().slice(0, FIELD_LIMITS.ORG_MAX) }
            : {}),
          source: 'BOOKING',
          eventId: params.event.id,
          eventTitle: safeEventTitle,
          interestCategory: (params.event.category || 'General').slice(0, FIELD_LIMITS.CATEGORY_MAX),
          totalValue: params.totalAmount,
          createdAt: serverTimestamp(),
        });
      });
    } catch (txErr) {
      // If a concurrent redirect/modal race already settled the booking, treat cleanly as idempotent
      const concurrentId = await findExistingBookingByOrderId(params.userId, params.orderId).catch(() => null);
      if (concurrentId) {
        return { bookingId: concurrentId, alreadySettled: true };
      }
      if (txErr instanceof Error && txErr.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(txErr, OperationType.WRITE, 'bookings');
      }
      throw txErr;
    }

    return { bookingId: params.bookingId, alreadySettled: false };
  } finally {
    inFlightOrders.delete(lockKey);
  }
}
