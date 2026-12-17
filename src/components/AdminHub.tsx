import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  useAdminBookings,
  useAdminLeads,
  useAdminUsers,
  useAllEvents,
} from '../hooks/useEventlyData';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportLeadsToCsv, formatEventDate, formatINR, formatTimestamp } from '../lib/format';
import { FIELD_LIMITS } from '../types/evently';
import type { EventStatus, LeadRecord, UserRole } from '../types/evently';

type AdminTab = 'leads' | 'users' | 'events' | 'transactions';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;

function clampName(rawName: string | undefined, fallbackEmail: string | undefined): string {
  const candidate = (rawName?.trim() || fallbackEmail?.split('@')[0] || 'Member').slice(0, FIELD_LIMITS.NAME_MAX);
  return candidate.length >= 2 ? candidate : 'Member';
}

function clampEmail(rawEmail: string | undefined): string {
  const candidate = (rawEmail?.trim() || 'member@evently.app').slice(0, 160);
  return candidate.length >= 3 ? candidate : 'member@evently.app';
}

export function AdminHub() {
  const { firebaseUser, profile } = useAuth();
  const isAdmin = profile?.role === 'ADMIN';

  const [tab, setTab] = useState<AdminTab>('leads');
  const [leadFilter, setLeadFilter] = useState<'ALL' | 'SIGNUP' | 'BOOKING' | 'INQUIRY'>('ALL');
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const autoSyncTriggeredRef = useRef(false);

  const { data: leads, loading: leadsLoading, error: leadsError } = useAdminLeads(isAdmin);
  const { data: users, loading: usersLoading, error: usersError } = useAdminUsers(isAdmin);
  const { data: events, loading: eventsLoading, error: eventsError } = useAllEvents(isAdmin);
  const { data: bookings, loading: bookingsLoading, error: bookingsError } = useAdminBookings(isAdmin);

  const queryError = leadsError || usersError || eventsError || bookingsError || syncError;

  const eventById = useMemo(() => {
    const map = new Map<string, (typeof events)[number]>();
    for (const evt of events) map.set(evt.id, evt);
    return map;
  }, [events]);

  const userById = useMemo(() => {
    const map = new Map<string, (typeof users)[number]>();
    for (const u of users) map.set(u.uid, u);
    return map;
  }, [users]);

  const pendingSync = useMemo(() => {
    const signupUserIds = new Set(
      leads.filter((l) => l.source === 'SIGNUP').map((l) => l.userId)
    );
    const leadIds = new Set(leads.map((l) => l.id));

    const missingUsers = users.filter(
      (u) => VALID_ID_RE.test(u.uid) && !signupUserIds.has(u.uid) && !leadIds.has(`lead_signup_${u.uid}`)
    );

    const missingBookings = bookings.filter(
      (b) =>
        VALID_ID_RE.test(b.id) &&
        VALID_ID_RE.test(b.userId) &&
        !leadIds.has(`lead_${b.id}`)
    );

    const leadsMissingOrganizer: Array<{ lead: LeadRecord; organizerId: string }> = [];
    for (const lead of leads) {
      if ((lead.source === 'BOOKING' || lead.source === 'INQUIRY') && !lead.organizerId && lead.eventId) {
        const evt = eventById.get(lead.eventId);
        if (evt?.organizerId && VALID_ID_RE.test(evt.organizerId)) {
          leadsMissingOrganizer.push({ lead, organizerId: evt.organizerId });
        }
      }
    }

    return {
      missingUsers,
      missingBookings,
      leadsMissingOrganizer,
      total: missingUsers.length + missingBookings.length + leadsMissingOrganizer.length,
    };
  }, [leads, users, bookings, eventById]);

  const handleSyncHistoricalLeads = useCallback(
    async (isAuto = false) => {
      if (!isAdmin || syncing) return;
      if (pendingSync.total === 0) {
        if (!isAuto) {
          setSyncNotice('All existing users and confirmed bookings are already synced in the Lead Pipeline.');
        }
        return;
      }

      setSyncing(true);
      setSyncError(null);
      if (!isAuto) setSyncNotice(null);

      let signupCount = 0;
      let bookingCount = 0;
      let linkedCount = 0;

      try {
        await Promise.all([
          ...pendingSync.missingUsers.map(async (u) => {
            await setDoc(doc(db, 'leads', `lead_signup_${u.uid}`), {
              userId: u.uid,
              name: clampName(u.name, u.email),
              email: clampEmail(u.email),
              ...(u.phone?.trim() ? { phone: u.phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) } : {}),
              ...(u.organization?.trim()
                ? { organization: u.organization.trim().slice(0, FIELD_LIMITS.ORG_MAX) }
                : {}),
              source: 'SIGNUP',
              interestCategory: (u.role || 'ATTENDEE').slice(0, FIELD_LIMITS.CATEGORY_MAX),
              totalValue: 0,
              createdAt: serverTimestamp(),
            });
            signupCount += 1;
          }),
          ...pendingSync.missingBookings.map(async (b) => {
            const evt = eventById.get(b.eventId);
            const buyer = userById.get(b.userId);
            const organizerId = VALID_ID_RE.test(b.organizerId || '')
              ? b.organizerId
              : evt?.organizerId;

            await setDoc(doc(db, 'leads', `lead_${b.id}`), {
              userId: b.userId,
              ...(organizerId && VALID_ID_RE.test(organizerId) ? { organizerId } : {}),
              name: clampName(b.attendeeName || buyer?.name, b.attendeeEmail || buyer?.email),
              email: clampEmail(b.attendeeEmail || buyer?.email),
              ...(buyer?.phone?.trim() ? { phone: buyer.phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) } : {}),
              ...(buyer?.organization?.trim()
                ? { organization: buyer.organization.trim().slice(0, FIELD_LIMITS.ORG_MAX) }
                : {}),
              source: 'BOOKING',
              ...(VALID_ID_RE.test(b.eventId || '') ? { eventId: b.eventId } : {}),
              ...(b.eventTitle?.trim()
                ? { eventTitle: b.eventTitle.trim().slice(0, FIELD_LIMITS.TITLE_MAX) }
                : {}),
              ...(evt?.category?.trim()
                ? { interestCategory: evt.category.trim().slice(0, FIELD_LIMITS.CATEGORY_MAX) }
                : {}),
              totalValue: Math.max(0, Number(b.totalAmount) || 0),
              createdAt: serverTimestamp(),
            });
            bookingCount += 1;
          }),
          ...pendingSync.leadsMissingOrganizer.map(async ({ lead, organizerId }) => {
            await updateDoc(doc(db, 'leads', lead.id), { organizerId });
            linkedCount += 1;
          }),
        ]);

        const parts: string[] = [];
        if (signupCount > 0) parts.push(`${signupCount} user signup${signupCount === 1 ? '' : 's'}`);
        if (bookingCount > 0) parts.push(`${bookingCount} booking${bookingCount === 1 ? '' : 's'}`);
        if (linkedCount > 0) parts.push(`${linkedCount} organizer link${linkedCount === 1 ? '' : 's'}`);
        if (parts.length > 0) {
          setSyncNotice(`Synced ${parts.join(', ')} into the Lead Pipeline.`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to sync historical leads.';
        setSyncError(message);
        handleFirestoreError(err, OperationType.WRITE, 'leads');
      } finally {
        setSyncing(false);
      }
    },
    [isAdmin, syncing, pendingSync, eventById, userById]
  );

  // Automatically backfill historical users and bookings once live collections finish initial load
  useEffect(() => {
    if (
      !isAdmin ||
      autoSyncTriggeredRef.current ||
      leadsLoading ||
      usersLoading ||
      eventsLoading ||
      bookingsLoading ||
      leadsError ||
      usersError ||
      bookingsError
    ) {
      return;
    }
    if (pendingSync.total > 0) {
      autoSyncTriggeredRef.current = true;
      void handleSyncHistoricalLeads(true);
    }
  }, [
    isAdmin,
    leadsLoading,
    usersLoading,
    eventsLoading,
    bookingsLoading,
    leadsError,
    usersError,
    bookingsError,
    pendingSync.total,
    handleSyncHistoricalLeads,
  ]);

  const filteredLeads = useMemo(
    () => (leadFilter === 'ALL' ? leads : leads.filter((l) => l.source === leadFilter)),
    [leads, leadFilter]
  );

  const totalVolume = useMemo(
    () => bookings.reduce((sum, b) => sum + (b.totalAmount || 0), 0),
    [bookings]
  );

  async function handleRoleChange(targetUid: string, nextRole: UserRole) {
    if (!firebaseUser) return;
    try {
      await updateDoc(doc(db, 'users', targetUid), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
      if (nextRole === 'ADMIN') {
        await setDoc(doc(db, 'admins', targetUid), {
          uid: targetUid,
          grantedBy: firebaseUser.uid,
          createdAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'admins', targetUid)).catch(() => undefined);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
    }
  }

  async function handleEventStatus(eventId: string, nextStatus: EventStatus) {
    try {
      await updateDoc(doc(db, 'events', eventId), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${eventId}`);
    }
  }

  return (
    <section className="mx-auto max-w-7xl px-6 py-14 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-white/15 pb-6">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
            Platform Administration
          </p>
          <h1 className="font-display mt-2 text-4xl font-bold text-white">
            Admin Control &amp; Real-Time Leads
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleSyncHistoricalLeads(false)}
            disabled={syncing || leadsLoading || usersLoading || bookingsLoading}
            className="inline-flex items-center gap-2 border border-white/30 bg-black px-5 py-3 text-xs font-semibold tracking-wider text-white uppercase hover:border-white hover:bg-[#111111] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing
              ? 'Syncing Leads...'
              : pendingSync.total > 0
              ? `Sync Historical Leads (${pendingSync.total})`
              : 'Sync Historical Leads'}
          </button>
          <button
            type="button"
            onClick={() => exportLeadsToCsv(filteredLeads)}
            disabled={filteredLeads.length === 0}
            className="inline-flex items-center gap-2 border border-white bg-white px-5 py-3 text-xs font-semibold tracking-wider text-black uppercase hover:bg-white/90 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            Export Leads CSV
          </button>
        </div>
      </div>

      {queryError && (
        <div
          className="flex items-start gap-3 border border-[#E5484D] bg-[#111111] px-5 py-4 text-xs text-white"
          role="alert"
        >
          <AlertTriangle className="h-4 w-4 text-[#E5484D] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold uppercase tracking-wider text-[#E5484D]">
              Dashboard Query Error
            </p>
            <p className="text-white/80">{queryError}</p>
          </div>
        </div>
      )}

      {syncNotice && (
        <div className="border border-white/30 bg-[#111111] px-5 py-3 text-xs text-white" role="status">
          {syncNotice}
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#374151] bg-black divide-y lg:divide-y-0 lg:divide-x divide-[#374151]">
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Captured Leads</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">{leads.length}</p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Accounts</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">{users.length}</p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Events</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">{events.length}</p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Gross Volume</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {formatINR(totalVolume)}
          </p>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-white/15 pb-4">
        {([
          { id: 'leads', label: 'Leads Pipeline' },
          { id: 'users', label: 'Users & Roles' },
          { id: 'events', label: 'Events Moderation' },
          { id: 'transactions', label: 'Transactions' },
        ] as const).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider border whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'border-white bg-white text-black'
                : 'border-white/20 bg-black text-white/70 hover:border-white/50 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Leads Tab */}
      {tab === 'leads' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'SIGNUP', 'BOOKING', 'INQUIRY'] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setLeadFilter(src)}
                className={`px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider border cursor-pointer ${
                  leadFilter === src
                    ? 'border-white bg-[#111111] text-white'
                    : 'border-white/15 bg-black text-white/55 hover:text-white'
                }`}
              >
                {src}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto border border-[#374151] bg-black">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Phone / Org</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Event / Interest</th>
                  <th className="px-4 py-3 text-right">Value</th>
                  <th className="px-4 py-3">Captured</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {leadsLoading && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                      Syncing real-time leads...
                    </td>
                  </tr>
                )}
                {!leadsLoading && leadsError && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#E5484D]">
                      Unable to load leads: {leadsError}
                    </td>
                  </tr>
                )}
                {!leadsLoading && !leadsError && filteredLeads.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                      No leads captured yet. Registrations, bookings, and inquiries appear here live.
                    </td>
                  </tr>
                )}
                {filteredLeads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-[#111111]">
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{lead.name}</p>
                      <p className="font-mono text-[11px] text-white/60">{lead.email}</p>
                    </td>
                    <td className="px-4 py-3 text-white/70">
                      {lead.phone || '—'} · {lead.organization || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-white">{lead.source}</td>
                    <td className="px-4 py-3 text-white/80">
                      {lead.eventTitle || lead.interestCategory || 'Platform'}
                    </td>
                    <td className="px-4 py-3 font-mono text-right tabular-nums text-white">
                      {formatINR(lead.totalValue || 0)}
                    </td>
                    <td className="px-4 py-3 text-white/60 whitespace-nowrap">
                      {formatTimestamp(lead.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Users & Roles Tab */}
      {tab === 'users' && (
        <div className="overflow-x-auto border border-[#374151] bg-black">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {usersLoading && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-white/50">
                    Loading accounts...
                  </td>
                </tr>
              )}
              {!usersLoading && usersError && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#E5484D]">
                    Unable to load accounts: {usersError}
                  </td>
                </tr>
              )}
              {!usersLoading && !usersError && users.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-white/50">
                    No accounts found.
                  </td>
                </tr>
              )}
              {users.map((u) => (
                <tr key={u.uid} className="hover:bg-[#111111]">
                  <td className="px-4 py-3 font-medium text-white">{u.name}</td>
                  <td className="px-4 py-3 font-mono text-white/70">{u.email}</td>
                  <td className="px-4 py-3">
                    <select
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.uid, e.target.value as UserRole)}
                      className="border border-white/25 bg-black px-2.5 py-1.5 font-mono text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="ATTENDEE">ATTENDEE</option>
                      <option value="ORGANIZER">ORGANIZER</option>
                      <option value="STAFF">STAFF</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-white/60">{formatTimestamp(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Events Moderation Tab */}
      {tab === 'events' && (
        <div className="overflow-x-auto border border-[#374151] bg-black">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Organizer</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {eventsLoading && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-white/50">
                    Loading events...
                  </td>
                </tr>
              )}
              {!eventsLoading && eventsError && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#E5484D]">
                    Unable to load events: {eventsError}
                  </td>
                </tr>
              )}
              {!eventsLoading && !eventsError && events.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-white/50">
                    No events found.
                  </td>
                </tr>
              )}
              {events.map((evt) => (
                <tr key={evt.id} className="hover:bg-[#111111]">
                  <td className="px-4 py-3 font-medium text-white">{evt.title}</td>
                  <td className="px-4 py-3 text-white/70">{evt.organizerName}</td>
                  <td className="px-4 py-3 font-mono text-white/70">{formatEventDate(evt.date)}</td>
                  <td className="px-4 py-3">
                    <select
                      value={evt.status}
                      onChange={(e) => handleEventStatus(evt.id, e.target.value as EventStatus)}
                      className="border border-white/25 bg-black px-2.5 py-1.5 font-mono text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="PUBLISHED">PUBLISHED</option>
                      <option value="DRAFT">DRAFT</option>
                      <option value="CANCELLED">CANCELLED</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Transactions Tab */}
      {tab === 'transactions' && (
        <div className="overflow-x-auto border border-[#374151] bg-black">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Attendee</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Gateway</th>
                <th className="px-4 py-3">Order / Payment</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {bookingsLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                    Loading transactions...
                  </td>
                </tr>
              )}
              {!bookingsLoading && bookingsError && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#E5484D]">
                    Unable to load transactions: {bookingsError}
                  </td>
                </tr>
              )}
              {!bookingsLoading && !bookingsError && bookings.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                    No confirmed transactions yet.
                  </td>
                </tr>
              )}
              {bookings.map((b) => {
                const gatewayLabel = (b.gateway || 'razorpay').toUpperCase();
                return (
                  <tr key={b.id} className="hover:bg-[#111111]">
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{b.attendeeName}</p>
                      <p className="font-mono text-[11px] text-white/55">{b.attendeeEmail}</p>
                    </td>
                    <td className="px-4 py-3 text-white/85">{b.eventTitle}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-white/75">{gatewayLabel}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-white/65">
                      {b.razorpayOrderId} · {b.razorpayPaymentId}
                    </td>
                    <td className="px-4 py-3 font-mono text-right tabular-nums text-white">
                      {formatINR(b.totalAmount)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#16A34A]">{b.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
