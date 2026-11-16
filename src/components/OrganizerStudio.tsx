import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Download, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportLeadsToCsv, formatEventDate, formatINR, formatTimestamp } from '../lib/format';
import { EVENT_CATEGORIES, FIELD_LIMITS, PRESET_BANNERS } from '../types/evently';
import type { BookingRecord, EventItem, EventStatus, LeadRecord, TicketTier } from '../types/evently';

interface OrganizerStudioProps {
  events: EventItem[];
  bookings: BookingRecord[];
  leads: LeadRecord[];
  loading: boolean;
  leadsLoading?: boolean;
  leadsError?: string | null;
}

type StudioTab = 'events' | 'leads';

interface DraftTier {
  id: string;
  name: string;
  price: string;
  capacity: string;
  soldCount: number;
}

const DEFAULT_TIERS: DraftTier[] = [
  { id: 'regular', name: 'Regular', price: '499', capacity: '150', soldCount: 0 },
  { id: 'vip', name: 'VIP', price: '1499', capacity: '40', soldCount: 0 },
];

export function OrganizerStudio({
  events,
  bookings,
  leads,
  loading,
  leadsLoading = false,
  leadsError = null,
}: OrganizerStudioProps) {
  const { firebaseUser, profile } = useAuth();
  const [studioTab, setStudioTab] = useState<StudioTab>('events');
  const [leadSourceFilter, setLeadSourceFilter] = useState<'ALL' | 'BOOKING' | 'INQUIRY'>('ALL');
  const [leadEventFilter, setLeadEventFilter] = useState<string>('ALL');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>('Technology');
  const [venue, setVenue] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('19:00');
  const [status, setStatus] = useState<EventStatus>('PUBLISHED');
  const [bannerImage, setBannerImage] = useState<string>(PRESET_BANNERS[1].url);
  const [tiers, setTiers] = useState<DraftTier[]>(DEFAULT_TIERS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const grossRevenue = bookings.reduce((s, b) => s + (b.totalAmount || 0), 0);
    const ticketsSold = events.reduce(
      (s, evt) => s + evt.ticketTiers.reduce((ts, tier) => ts + tier.soldCount, 0),
      0
    );
    const totalCheckIns = events.reduce((s, evt) => s + (evt.checkedInCount || 0), 0);
    const publishedCount = events.filter((e) => e.status === 'PUBLISHED').length;
    return { grossRevenue, ticketsSold, totalCheckIns, publishedCount, totalLeads: leads.length };
  }, [events, bookings, leads.length]);

  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (leadSourceFilter !== 'ALL' && lead.source !== leadSourceFilter) return false;
      if (leadEventFilter !== 'ALL' && lead.eventId !== leadEventFilter) return false;
      return true;
    });
  }, [leads, leadSourceFilter, leadEventFilter]);

  function openCreate() {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setCategory('Technology');
    setVenue('');
    setDate(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    setTime('19:00');
    setStatus('PUBLISHED');
    setBannerImage(PRESET_BANNERS[1].url);
    setTiers(DEFAULT_TIERS.map((t) => ({ ...t })));
    setError(null);
    setDrawerOpen(true);
  }

  function openEdit(event: EventItem) {
    setEditingId(event.id);
    setTitle(event.title);
    setDescription(event.description);
    setCategory(event.category);
    setVenue(event.venue);
    setDate(event.date.slice(0, 10));
    setTime(event.time);
    setStatus(event.status);
    setBannerImage(event.bannerImage);
    setTiers(
      event.ticketTiers.map((t) => ({
        id: t.id,
        name: t.name,
        price: String(t.price),
        capacity: String(t.capacity),
        soldCount: t.soldCount,
      }))
    );
    setError(null);
    setDrawerOpen(true);
  }

  function addTierRow() {
    if (tiers.length >= FIELD_LIMITS.TIERS_MAX) return;
    setTiers((prev) => [
      ...prev,
      { id: `tier_${Date.now().toString(36)}`, name: '', price: '999', capacity: '50', soldCount: 0 },
    ]);
  }

  function removeTierRow(index: number) {
    if (tiers.length <= 1) return;
    setTiers((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    if (!firebaseUser || !profile) return;

    setError(null);
    const cleanTiers: TicketTier[] = tiers.map((t, idx) => ({
      id: t.id || `tier_${idx + 1}`,
      name: t.name.trim(),
      price: Math.max(1, Number(t.price) || 0),
      capacity: Math.max(t.soldCount, Math.floor(Number(t.capacity) || 0)),
      soldCount: t.soldCount,
    }));

    if (cleanTiers.some((t) => !t.name || t.capacity <= 0)) {
      setError('Every ticket tier requires a name, positive INR price, and valid capacity.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        organizerName: profile.name.slice(0, FIELD_LIMITS.NAME_MAX),
        title: title.trim().slice(0, FIELD_LIMITS.TITLE_MAX),
        description: description.trim().slice(0, FIELD_LIMITS.DESCRIPTION_MAX),
        bannerImage: bannerImage.trim(),
        category,
        venue: venue.trim().slice(0, FIELD_LIMITS.VENUE_MAX),
        date,
        time: time.trim(),
        status,
        ticketTiers: cleanTiers,
        updatedAt: serverTimestamp(),
      };

      if (editingId) {
        await updateDoc(doc(db, 'events', editingId), payload);
      } else {
        await addDoc(collection(db, 'events'), {
          ...payload,
          organizerId: firebaseUser.uid,
          checkedInCount: 0,
          createdAt: serverTimestamp(),
        });
      }
      setDrawerOpen(false);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.WRITE, 'events');
      }
      setError(err instanceof Error ? err.message : 'Unable to save event.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(eventId: string) {
    try {
      await deleteDoc(doc(db, 'events', eventId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${eventId}`);
    }
  }

  return (
    <section className="mx-auto max-w-7xl px-6 py-14 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-white/15 pb-6">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">Organizer Studio</p>
          <h1 className="font-display mt-2 text-4xl font-bold text-white">Event &amp; Tier Operations</h1>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 border border-white bg-white px-6 py-3.5 text-xs font-semibold tracking-wider text-black uppercase hover:bg-white/90 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Create New Event
        </button>
      </div>

      {/* 5-Column KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 border border-[#374151] bg-black divide-y lg:divide-y-0 lg:divide-x divide-[#374151]">
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Active Events</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {metrics.publishedCount}
          </p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Passes Sold</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {metrics.ticketsSold}
          </p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Gross Revenue</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {formatINR(metrics.grossRevenue)}
          </p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Gate Check-Ins</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {metrics.totalCheckIns}
          </p>
        </div>
        <div className="p-6">
          <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">Event Leads</p>
          <p className="font-mono mt-2 text-3xl font-semibold text-white tabular-nums">
            {metrics.totalLeads}
          </p>
        </div>
      </div>

      {/* Studio Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-white/15 pb-4">
        <button
          type="button"
          onClick={() => setStudioTab('events')}
          className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider border whitespace-nowrap shrink-0 cursor-pointer ${
            studioTab === 'events'
              ? 'border-white bg-white text-black'
              : 'border-white/20 bg-black text-white/70 hover:border-white/50 hover:text-white'
          }`}
        >
          Your Events ({events.length})
        </button>
        <button
          type="button"
          onClick={() => setStudioTab('leads')}
          className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider border whitespace-nowrap shrink-0 cursor-pointer ${
            studioTab === 'leads'
              ? 'border-white bg-white text-black'
              : 'border-white/20 bg-black text-white/70 hover:border-white/50 hover:text-white'
          }`}
        >
          Event Leads &amp; Inquiries ({leads.length})
        </button>
      </div>

      {/* Events Management Table */}
      {studioTab === 'events' && (
        <div className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Your Events</h2>

          {loading && <div className="h-40 border border-[#374151] bg-[#111111] animate-pulse" />}

          {!loading && events.length === 0 && (
            <div className="border border-white/20 bg-[#111111] p-10 text-center rounded-md space-y-3">
              <p className="font-display text-xl font-bold text-white">No events published yet</p>
              <p className="text-xs text-white/60">
                Create your first multi-tier event to start accepting live Razorpay bookings.
              </p>
            </div>
          )}

          {!loading && events.length > 0 && (
            <div className="overflow-x-auto border border-[#374151] bg-black">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Title</th>
                    <th className="px-4 py-3">Date &amp; Venue</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Sold / Capacity</th>
                    <th className="px-4 py-3 text-right">Checked-In</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {events.map((evt) => {
                    const sold = evt.ticketTiers.reduce((s, t) => s + t.soldCount, 0);
                    const cap = evt.ticketTiers.reduce((s, t) => s + t.capacity, 0);
                    return (
                      <tr key={evt.id} className="hover:bg-[#111111]">
                        <td className="px-4 py-3.5 font-medium text-white">{evt.title}</td>
                        <td className="px-4 py-3.5 text-white/70">
                          {formatEventDate(evt.date)} · {evt.venue}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-white">{evt.status}</td>
                        <td className="px-4 py-3.5 font-mono text-right tabular-nums text-white">
                          {sold} / {cap}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-right tabular-nums text-white">
                          {evt.checkedInCount}
                        </td>
                        <td className="px-4 py-3.5 text-right space-x-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEdit(evt)}
                            className="text-white/80 hover:text-white underline underline-offset-4 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(evt.id)}
                            className="text-[#E5484D] hover:underline underline-offset-4 cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Organizer Event Leads & Inquiries Table */}
      {studioTab === 'leads' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(['ALL', 'BOOKING', 'INQUIRY'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setLeadSourceFilter(src)}
                  className={`px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider border cursor-pointer ${
                    leadSourceFilter === src
                      ? 'border-white bg-[#111111] text-white'
                      : 'border-white/15 bg-black text-white/55 hover:text-white'
                  }`}
                >
                  {src}
                </button>
              ))}
              {events.length > 0 && (
                <select
                  value={leadEventFilter}
                  onChange={(e) => setLeadEventFilter(e.target.value)}
                  aria-label="Filter leads by event"
                  className="border border-white/25 bg-black px-3 py-1.5 text-[11px] font-medium text-white focus:border-white focus:outline-none"
                >
                  <option value="ALL">All Events</option>
                  {events.map((evt) => (
                    <option key={evt.id} value={evt.id}>
                      {evt.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={() => exportLeadsToCsv(filteredLeads)}
              disabled={filteredLeads.length === 0}
              className="inline-flex items-center gap-2 border border-white/30 bg-black px-4 py-2 text-xs font-semibold tracking-wider text-white uppercase hover:border-white hover:bg-[#111111] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>

          {leadsError && (
            <div className="border border-[#E5484D] bg-[#111111] px-4 py-3 text-xs text-[#E5484D]" role="alert">
              Unable to load event leads: {leadsError}
            </div>
          )}

          <div className="overflow-x-auto border border-[#374151] bg-black">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Phone / Org</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3 text-right">Value</th>
                  <th className="px-4 py-3">Captured</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {leadsLoading && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                      Syncing event leads...
                    </td>
                  </tr>
                )}
                {!leadsLoading && !leadsError && filteredLeads.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-white/50">
                      No event leads or corporate inquiries captured for your events yet.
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
                      {lead.eventTitle || lead.interestCategory || 'Event'}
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

      {/* Create / Edit Event Modal */}
      {drawerOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] overflow-y-auto w-full max-w-2xl border border-white/30 bg-[#111111] p-6 sm:p-8">
            <div className="flex items-center justify-between border-b border-white/15 pb-4">
              <h2 className="font-display text-2xl font-bold text-white">
                {editingId ? 'Edit Event' : 'Create & Publish Event'}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-2 text-white/70 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEvent} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                  Event Title
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={FIELD_LIMITS.TITLE_MAX}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="TechCon Prestige Summit 2026"
                  className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full border border-white/25 bg-black px-3 py-3 text-sm text-white focus:border-white focus:outline-none"
                  >
                    {EVENT_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full border border-white/25 bg-black px-3 py-3 text-sm text-white focus:border-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                    Time
                  </label>
                  <input
                    type="text"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    placeholder="07:00 PM"
                    className="w-full border border-white/25 bg-black px-3 py-3 text-sm text-white focus:border-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                    Venue
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.VENUE_MAX}
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    placeholder="Nehru Centre Auditorium, Mumbai"
                    className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                    Publish Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as EventStatus)}
                    className="w-full border border-white/25 bg-black px-3 py-3 text-sm text-white focus:border-white focus:outline-none"
                  >
                    <option value="PUBLISHED">PUBLISHED</option>
                    <option value="DRAFT">DRAFT</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                  Architectural Banner Asset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                  {PRESET_BANNERS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setBannerImage(preset.url)}
                      className={`border p-2 text-[11px] text-left cursor-pointer ${
                        bannerImage === preset.url
                          ? 'border-white bg-white text-black font-semibold'
                          : 'border-white/20 bg-black text-white/70 hover:border-white/50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  value={bannerImage}
                  onChange={(e) => setBannerImage(e.target.value)}
                  className="w-full border border-white/25 bg-black px-4 py-2.5 text-xs font-mono text-white/80 focus:border-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-white/75 mb-1.5">
                  Description
                </label>
                <textarea
                  required
                  rows={3}
                  minLength={10}
                  maxLength={FIELD_LIMITS.DESCRIPTION_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the program, speakers, dress code, and pass inclusions."
                  className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                />
              </div>

              {/* Ticket Tiers Builder */}
              <div className="border-t border-white/15 pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-white/75">
                    Ticket Tiers ({tiers.length}/{FIELD_LIMITS.TIERS_MAX})
                  </span>
                  {tiers.length < FIELD_LIMITS.TIERS_MAX && (
                    <button
                      type="button"
                      onClick={addTierRow}
                      className="text-xs font-semibold text-white underline underline-offset-4 cursor-pointer"
                    >
                      + Add Tier
                    </button>
                  )}
                </div>

                {tiers.map((tier, idx) => (
                  <div key={tier.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Tier Name"
                      value={tier.name}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                        )
                      }
                      className="col-span-5 border border-white/25 bg-black px-3 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                    <input
                      type="number"
                      required
                      min={1}
                      placeholder="INR"
                      value={tier.price}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, price: e.target.value } : row))
                        )
                      }
                      className="col-span-3 border border-white/25 bg-black px-3 py-2.5 text-xs font-mono text-white focus:border-white focus:outline-none"
                    />
                    <input
                      type="number"
                      required
                      min={Math.max(1, tier.soldCount)}
                      placeholder="Cap"
                      value={tier.capacity}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, capacity: e.target.value } : row))
                        )
                      }
                      className="col-span-3 border border-white/25 bg-black px-3 py-2.5 text-xs font-mono text-white focus:border-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeTierRow(idx)}
                      disabled={tiers.length <= 1 || tier.soldCount > 0}
                      aria-label="Remove tier"
                      className="col-span-1 flex justify-center text-white/50 hover:text-[#E5484D] disabled:opacity-25 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              {error && (
                <div className="border border-[#E5484D] bg-black p-3 text-xs text-[#E5484D]" role="alert">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="border border-white/30 bg-black px-5 py-3 text-xs font-semibold uppercase tracking-wider text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="border border-white bg-white px-6 py-3 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Publish Event'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
