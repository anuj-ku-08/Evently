import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import type { QueryConstraint } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { BookingRecord, EventItem, LeadRecord, TicketRecord, UserProfile } from '../types/evently';

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isNaN(t) ? 0 : t;
  }
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function useLiveQuery<T>(
  collectionName: string,
  constraints: QueryConstraint[],
  enabled: boolean,
  depKey: string,
  mapDoc: (id: string, data: Record<string, unknown>) => T,
  sortFn?: (a: T, b: T) => number
) {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setData([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = constraints.length > 0 ? query(collection(db, collectionName), ...constraints) : collection(db, collectionName);

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const rows = snapshot.docs.map((d) => mapDoc(d.id, d.data() as Record<string, unknown>));
        if (sortFn) rows.sort(sortFn);
        setData(rows);
        setError(null);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, collectionName);
      }
    );

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionName, enabled, depKey]);

  return { data, loading, error };
}

export function usePublishedEvents() {
  return useLiveQuery<EventItem>(
    'events',
    [where('status', '==', 'PUBLISHED')],
    true,
    'published',
    (id, d) => ({ id, ...(d as Omit<EventItem, 'id'>) }),
    (a, b) => toMillis(a.date) - toMillis(b.date)
  );
}

export function useAllEvents(enabled: boolean) {
  return useLiveQuery<EventItem>(
    'events',
    [],
    enabled,
    `all_events:${enabled}`,
    (id, d) => ({ id, ...(d as Omit<EventItem, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useOrganizerEvents(organizerId?: string) {
  return useLiveQuery<EventItem>(
    'events',
    organizerId ? [where('organizerId', '==', organizerId)] : [],
    Boolean(organizerId),
    `org_events:${organizerId || ''}`,
    (id, d) => ({ id, ...(d as Omit<EventItem, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useUserBookings(userId?: string) {
  return useLiveQuery<BookingRecord>(
    'bookings',
    userId ? [where('userId', '==', userId)] : [],
    Boolean(userId),
    `usr_bookings:${userId || ''}`,
    (id, d) => ({ id, ...(d as Omit<BookingRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useOrganizerBookings(organizerId?: string) {
  return useLiveQuery<BookingRecord>(
    'bookings',
    organizerId ? [where('organizerId', '==', organizerId)] : [],
    Boolean(organizerId),
    `org_bookings:${organizerId || ''}`,
    (id, d) => ({ id, ...(d as Omit<BookingRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useUserTickets(userId?: string) {
  return useLiveQuery<TicketRecord>(
    'tickets',
    userId ? [where('userId', '==', userId)] : [],
    Boolean(userId),
    `usr_tickets:${userId || ''}`,
    (id, d) => ({ id, ...(d as Omit<TicketRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useAdminLeads(enabled: boolean) {
  return useLiveQuery<LeadRecord>(
    'leads',
    [],
    enabled,
    `admin_leads:${enabled}`,
    (id, d) => ({ id, ...(d as Omit<LeadRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useAdminUsers(enabled: boolean) {
  return useLiveQuery<UserProfile>(
    'users',
    [],
    enabled,
    `admin_users:${enabled}`,
    (id, d) => ({ ...(d as Omit<UserProfile, 'uid'>), uid: id }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useAdminBookings(enabled: boolean) {
  return useLiveQuery<BookingRecord>(
    'bookings',
    [],
    enabled,
    `admin_bookings:${enabled}`,
    (id, d) => ({ id, ...(d as Omit<BookingRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}

export function useOrganizerLeads(organizerId?: string) {
  return useLiveQuery<LeadRecord>(
    'leads',
    organizerId ? [where('organizerId', '==', organizerId)] : [],
    Boolean(organizerId),
    `org_leads:${organizerId || ''}`,
    (id, d) => ({ id, ...(d as Omit<LeadRecord, 'id'>) }),
    (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
  );
}
