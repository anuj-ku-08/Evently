import { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Download } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  useAdminBookings,
  useAdminLeads,
  useAdminUsers,
  useAllEvents,
} from '../hooks/useEventlyData';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportLeadsToCsv, formatEventDate, formatINR, formatTimestamp } from '../lib/format';
import type { EventStatus, UserRole } from '../types/evently';

type AdminTab = 'leads' | 'users' | 'events' | 'transactions';

export function AdminHub() {
  const { firebaseUser, profile } = useAuth();
  const isAdmin = profile?.role === 'ADMIN';

  const [tab, setTab] = useState<AdminTab>('leads');
  const [leadFilter, setLeadFilter] = useState<'ALL' | 'SIGNUP' | 'BOOKING' | 'INQUIRY'>('ALL');

  const { data: leads, loading: leadsLoading } = useAdminLeads(isAdmin);
  const { data: users, loading: usersLoading } = useAdminUsers(isAdmin);
  const { data: events, loading: eventsLoading } = useAllEvents(isAdmin);
  const { data: bookings, loading: bookingsLoading } = useAdminBookings(isAdmin);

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
                {!leadsLoading && filteredLeads.length === 0 && (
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
                <th className="px-4 py-3">Razorpay Order / Payment</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {bookingsLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-white/50">
                    Loading transactions...
                  </td>
                </tr>
              )}
              {bookings.map((b) => (
                <tr key={b.id} className="hover:bg-[#111111]">
                  <td className="px-4 py-3">
                    <p className="font-medium text-white">{b.attendeeName}</p>
                    <p className="font-mono text-[11px] text-white/55">{b.attendeeEmail}</p>
                  </td>
                  <td className="px-4 py-3 text-white/85">{b.eventTitle}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-white/65">
                    {b.razorpayOrderId} · {b.razorpayPaymentId}
                  </td>
                  <td className="px-4 py-3 font-mono text-right tabular-nums text-white">
                    {formatINR(b.totalAmount)}
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#16A34A]">{b.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
