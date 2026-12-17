import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, Ticket } from 'lucide-react';
import { formatEventDate, formatINR, formatTimestamp } from '../lib/format';
import type { BookingRecord, TicketRecord } from '../types/evently';

interface QrCanvasProps {
  token: string;
  ticketId: string;
  eventTitle: string;
}

function QrPassImage({ token, ticketId, eventTitle }: QrCanvasProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void import('qrcode').then(async (QRCode) => {
      const url = await QRCode.toDataURL(token, {
        width: 240,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      if (active) setDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [token]);

  function handleDownload() {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `evently-pass-${ticketId.slice(0, 10)}.png`;
    link.click();
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="border border-white/25 bg-white p-2">
        {dataUrl ? (
          <img src={dataUrl} alt={`QR pass for ${eventTitle}`} className="h-44 w-44 block" />
        ) : (
          <div className="h-44 w-44 bg-neutral-200 animate-pulse" />
        )}
      </div>
      <button
        type="button"
        onClick={handleDownload}
        disabled={!dataUrl}
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-white/75 hover:text-white uppercase cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        Download QR Pass
      </button>
    </div>
  );
}

interface TicketWalletProps {
  tickets: TicketRecord[];
  bookings: BookingRecord[];
  loading: boolean;
  onBrowseEvents: () => void;
}

export function TicketWallet({ tickets, bookings, loading, onBrowseEvents }: TicketWalletProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function copyToken(id: string, token: string) {
    await navigator.clipboard.writeText(token);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <section className="mx-auto max-w-7xl px-6 py-14 space-y-12">
      <div className="border-b border-white/15 pb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">Digital Wallet</p>
          <h1 className="font-display mt-2 text-4xl font-bold text-white">My Passes &amp; Orders</h1>
        </div>
        <p className="font-mono text-xs text-white/60 tabular-nums">
          {tickets.length} Issued Passes · {bookings.length} Orders
        </p>
      </div>

      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2].map((n) => (
            <div key={n} className="h-64 border border-[#374151] bg-[#111111] animate-pulse" />
          ))}
        </div>
      )}

      {!loading && tickets.length === 0 && (
        <div className="border border-white/20 bg-[#111111] p-12 text-center rounded-md space-y-4">
          <Ticket className="mx-auto h-10 w-10 text-white/40" />
          <h2 className="font-display text-2xl font-bold text-white">No passes in your wallet yet</h2>
          <p className="text-sm text-white/65 max-w-md mx-auto">
            Book an upcoming event to generate cryptographically signed QR passes for contactless entry.
          </p>
          <button
            type="button"
            onClick={onBrowseEvents}
            className="mt-2 border border-white bg-white px-6 py-3 text-xs font-semibold tracking-wider text-black uppercase hover:bg-white/90 cursor-pointer"
          >
            Explore Events
          </button>
        </div>
      )}

      {!loading && tickets.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {tickets.map((ticket) => (
            <div
              key={ticket.id}
              className="flex flex-col sm:flex-row items-center sm:items-stretch justify-between gap-6 border border-[#374151] bg-[#111111] rounded-md p-6"
            >
              <div className="flex-1 flex flex-col justify-between space-y-4 w-full">
                <div>
                  <div className="flex items-center gap-2 text-xs text-white/60">
                    <span>{ticket.tierName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatEventDate(ticket.eventDate)}</span>
                  </div>
                  <h3 className="font-display mt-1.5 text-2xl font-bold text-white">
                    {ticket.eventTitle}
                  </h3>
                  <p className="mt-1 text-xs text-white/65">{ticket.eventVenue}</p>
                </div>

                <div className="border-t border-white/15 pt-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-white/50">Pass Holder</span>
                    <span className="text-white font-medium">{ticket.attendeeName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/50">Gate Status</span>
                    {ticket.isUsed ? (
                      <span className="inline-flex items-center gap-1 text-[#16A34A] font-semibold">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Checked-In ({formatTimestamp(ticket.checkedInAt)})
                      </span>
                    ) : (
                      <span className="text-white font-semibold">Valid for Entry</span>
                    )}
                  </div>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => copyToken(ticket.id, ticket.qrCodeToken)}
                    className="inline-flex items-center gap-1.5 border border-white/25 bg-black px-3 py-2 text-[11px] font-mono text-white/80 hover:border-white hover:text-white cursor-pointer"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedId === ticket.id ? 'Signed Token Copied' : 'Copy Signed QR Token'}
                  </button>
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-center border-t sm:border-t-0 sm:border-l border-white/15 pt-5 sm:pt-0 sm:pl-6">
                <QrPassImage token={ticket.qrCodeToken} ticketId={ticket.id} eventTitle={ticket.eventTitle} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Booking Order History Ledger */}
      {bookings.length > 0 && (
        <div className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Order History</h2>
          <div className="overflow-x-auto border border-[#374151] bg-black">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/15 bg-[#111111] text-white/60 uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Order ID</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Gateway</th>
                  <th className="px-4 py-3">Payment ID</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {bookings.map((b) => {
                  const gatewayLabel = (b.gateway || 'razorpay').toUpperCase();
                  return (
                    <tr key={b.id} className="hover:bg-[#111111]">
                      <td className="px-4 py-3 font-mono text-white/80">{b.razorpayOrderId}</td>
                      <td className="px-4 py-3 text-white font-medium">{b.eventTitle}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-white/75">{gatewayLabel}</td>
                      <td className="px-4 py-3 font-mono text-white/65">{b.razorpayPaymentId}</td>
                      <td className="px-4 py-3 font-mono text-right text-white tabular-nums">
                        {formatINR(b.totalAmount)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#16A34A]">{b.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
