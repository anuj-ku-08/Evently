import type { EventItem, LeadRecord } from '../types/evently';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatINR(amount: number): string {
  return inrFormatter.format(amount);
}

export function formatEventDate(dateStr: string): string {
  if (!dateStr) return 'TBA';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTimestamp(value: unknown): string {
  if (!value) return 'Just now';
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
  return 'Just now';
}

export function getStartingPrice(event: EventItem): number {
  if (!event.ticketTiers.length) return 0;
  return Math.min(...event.ticketTiers.map((t) => t.price));
}

export function getRemainingTickets(event: EventItem): number {
  return event.ticketTiers.reduce((sum, tier) => sum + Math.max(0, tier.capacity - tier.soldCount), 0);
}

export function exportLeadsToCsv(leads: LeadRecord[]): void {
  const headers = ['Name', 'Email', 'Phone', 'Organization', 'Source', 'Event', 'Category', 'Value (INR)', 'Captured At'];
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = leads.map((lead) => [
    escape(lead.name),
    escape(lead.email),
    escape(lead.phone || ''),
    escape(lead.organization || ''),
    escape(lead.source),
    escape(lead.eventTitle || ''),
    escape(lead.interestCategory || ''),
    escape(lead.totalValue),
    escape(formatTimestamp(lead.createdAt)),
  ].join(','));

  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `evently-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
