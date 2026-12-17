import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { ArrowLeft, CheckCircle2, Minus, Plus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  createCashfreeOrder,
  createRazorpayOrder,
  getPaymentConfig,
  verifyCashfreeOrder,
  verifyRazorpayPayment,
} from '../lib/api';
import type { CreateOrderResponse, PaymentConfigResponse } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatEventDate, formatINR } from '../lib/format';
import {
  buildDeterministicBookingId,
  clearPendingCashfreeOrder,
  savePendingCashfreeOrder,
  settleVerifiedBooking,
} from '../lib/settlement';
import { FIELD_LIMITS } from '../types/evently';
import type { EventItem, PaymentGateway } from '../types/evently';
import { RazorpayTestModal } from './RazorpayTestModal';
import type { RazorpayCallbackPayload } from './RazorpayTestModal';

interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal?: { ondismiss?: () => void };
}

interface CashfreeCheckoutResult {
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}

interface CashfreeInstance {
  checkout: (options: {
    paymentSessionId: string;
    redirectTarget?: '_modal' | '_self' | '_blank' | '_top';
  }) => Promise<CashfreeCheckoutResult>;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;
  }
}

async function ensureCashfreeSdk(): Promise<(options: { mode: 'sandbox' | 'production' }) => CashfreeInstance> {
  if (window.Cashfree) return window.Cashfree;

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src*="sdk.cashfree.com/js/v3/cashfree.js"]');
    if (existing) {
      const start = Date.now();
      const timer = window.setInterval(() => {
        if (window.Cashfree) {
          window.clearInterval(timer);
          resolve();
        } else if (Date.now() - start > 8000) {
          window.clearInterval(timer);
          reject(new Error('Cashfree Checkout script timed out while loading.'));
        }
      }, 100);
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Cashfree Checkout SDK.'));
    document.head.appendChild(script);
  });

  if (!window.Cashfree) {
    throw new Error('Cashfree Checkout SDK is unavailable in this browser.');
  }
  return window.Cashfree;
}

interface EventDetailModalProps {
  event: EventItem | null;
  onClose: () => void;
  onRequireAuth: () => void;
  onGoToWallet: () => void;
}

export function EventDetailModal({ event, onClose, onRequireAuth, onGoToWallet }: EventDetailModalProps) {
  const { firebaseUser, profile } = useAuth();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedBookingId, setConfirmedBookingId] = useState<string | null>(null);
  const [showInquiry, setShowInquiry] = useState(false);
  const [inquiryPhone, setInquiryPhone] = useState('');
  const [inquiryOrg, setInquiryOrg] = useState('');
  const [inquirySent, setInquirySent] = useState(false);
  const [pendingTestOrder, setPendingTestOrder] = useState<CreateOrderResponse | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [selectedGateway, setSelectedGateway] = useState<PaymentGateway>('cashfree');

  const selectedItems = useMemo(() => {
    if (!event) return [];
    return event.ticketTiers
      .map((tier) => ({
        tier,
        quantity: quantities[tier.id] || 0,
      }))
      .filter((item) => item.quantity > 0);
  }, [event, quantities]);

  const totalAmount = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.tier.price * item.quantity, 0),
    [selectedItems]
  );

  useEffect(() => {
    if (!event) return;
    let active = true;
    setConfigLoading(true);
    void getPaymentConfig()
      .then((cfg) => {
        if (!active) return;
        setPaymentConfig(cfg);
        if (cfg.defaultGateway) {
          setSelectedGateway(cfg.defaultGateway);
        } else if (cfg.availableGateways[0]) {
          setSelectedGateway(cfg.availableGateways[0]);
        }
      })
      .catch(() => {
        if (!active) return;
        setPaymentConfig(null);
      })
      .finally(() => {
        if (active) setConfigLoading(false);
      });

    return () => {
      active = false;
    };
  }, [event?.id]);

  useEffect(() => {
    if (!event) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [event, onClose]);

  if (!event) return null;
  const activeEvent = event;

  function adjustQty(tierId: string, delta: number, maxAvailable: number) {
    setError(null);
    setQuantities((prev) => {
      const current = prev[tierId] || 0;
      const next = Math.max(0, Math.min(maxAvailable, Math.min(10, current + delta)));
      return { ...prev, [tierId]: next };
    });
  }

  async function finalizeRazorpayPayment(
    rzpResponse: RazorpayCallbackPayload,
    order: CreateOrderResponse
  ) {
    if (!firebaseUser || !profile) return;
    try {
      const bookingId = buildDeterministicBookingId(rzpResponse.razorpay_order_id);
      const verification = await verifyRazorpayPayment({
        bookingId,
        eventId: activeEvent.id,
        razorpayOrderId: rzpResponse.razorpay_order_id,
        razorpayPaymentId: rzpResponse.razorpay_payment_id,
        razorpaySignature: rzpResponse.razorpay_signature,
        items: order.verifiedItems.map((vi) => ({
          tierId: vi.tierId,
          tierName: vi.tierName,
          quantity: vi.quantity,
        })),
      });

      const settled = await settleVerifiedBooking({
        bookingId,
        gateway: 'razorpay',
        orderId: rzpResponse.razorpay_order_id,
        paymentId: rzpResponse.razorpay_payment_id,
        signature: rzpResponse.razorpay_signature,
        totalAmount: order.totalAmount,
        currency: order.currency,
        verifiedItems: order.verifiedItems,
        issuedTickets: verification.issuedTickets,
        event: {
          id: activeEvent.id,
          title: activeEvent.title,
          date: activeEvent.date,
          venue: activeEvent.venue,
          category: activeEvent.category,
          organizerId: activeEvent.organizerId,
        },
        userId: firebaseUser.uid,
        profile,
      });

      setPendingTestOrder(null);
      setConfirmedBookingId(settled.bookingId);
      setQuantities({});
    } catch (txErr) {
      setError(txErr instanceof Error ? txErr.message : 'Unable to finalize booking.');
      setPendingTestOrder(null);
    } finally {
      setProcessing(false);
    }
  }

  function launchHostedRazorpay(order: CreateOrderResponse) {
    if (!profile) return;
    if (!window.Razorpay) {
      setError('Razorpay Checkout script is still loading. Please try again in a moment.');
      setProcessing(false);
      return;
    }

    const rzp = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: 'Evently',
      description: activeEvent.title,
      order_id: order.orderId,
      prefill: {
        name: profile.name,
        email: profile.email,
        contact: profile.phone || '',
      },
      theme: { color: '#000000' },
      modal: {
        ondismiss: () => setProcessing(false),
      },
      handler: (rzpResponse) => {
        void finalizeRazorpayPayment(rzpResponse, order);
      },
    });
    rzp.open();
  }

  async function launchCashfreeCheckout() {
    if (!firebaseUser || !profile) return;

    const CashfreeCtor = await ensureCashfreeSdk();
    const order = await createCashfreeOrder({
      eventId: activeEvent.id,
      items: selectedItems.map((i) => ({ tierId: i.tier.id, quantity: i.quantity })),
      customerName: profile.name,
      customerPhone: profile.phone,
      returnOrigin: window.location.origin,
    });

    const bookingId = buildDeterministicBookingId(order.orderId);
    const eventContext = {
      id: activeEvent.id,
      title: activeEvent.title,
      date: activeEvent.date,
      venue: activeEvent.venue,
      category: activeEvent.category,
      organizerId: activeEvent.organizerId,
    };

    savePendingCashfreeOrder({
      userId: firebaseUser.uid,
      bookingId,
      orderId: order.orderId,
      totalAmount: order.totalAmount,
      currency: order.currency,
      verifiedItems: order.verifiedItems,
      event: eventContext,
    });

    const cashfree = CashfreeCtor({ mode: order.mode });
    const result = await cashfree.checkout({
      paymentSessionId: order.paymentSessionId,
      redirectTarget: '_modal',
    });

    if (result?.error) {
      clearPendingCashfreeOrder(order.orderId);
      setError(result.error.message || 'Cashfree checkout was cancelled or declined.');
      setProcessing(false);
      return;
    }

    if (result?.redirect) {
      // Cashfree redirected browser to bank/UPI flow; App.tsx recovers upon return to ?cf_order_id=...
      return;
    }

    try {
      const verification = await verifyCashfreeOrder({
        bookingId,
        eventId: activeEvent.id,
        cashfreeOrderId: order.orderId,
        items: order.verifiedItems.map((vi) => ({
          tierId: vi.tierId,
          tierName: vi.tierName,
          quantity: vi.quantity,
        })),
      });

      const settled = await settleVerifiedBooking({
        bookingId,
        gateway: 'cashfree',
        orderId: verification.cashfreeOrderId,
        paymentId: verification.cashfreePaymentId,
        signature: verification.cashfreeSignature,
        totalAmount: order.totalAmount,
        currency: order.currency,
        verifiedItems: order.verifiedItems,
        issuedTickets: verification.issuedTickets,
        event: eventContext,
        userId: firebaseUser.uid,
        profile,
      });

      clearPendingCashfreeOrder(order.orderId);
      setConfirmedBookingId(settled.bookingId);
      setQuantities({});
      setProcessing(false);
    } catch (verifyErr) {
      const msg = verifyErr instanceof Error ? verifyErr.message : 'Unable to verify Cashfree payment.';
      if (msg.toLowerCase().includes('currently active') || msg.toLowerCase().includes('not paid')) {
        clearPendingCashfreeOrder(order.orderId);
        setError('Payment was not completed. Please finish checkout to issue passes.');
      } else {
        setError(msg);
      }
      setProcessing(false);
    }
  }

  async function handleCheckout() {
    if (!firebaseUser || !profile) {
      onRequireAuth();
      return;
    }
    if (selectedItems.length === 0) {
      setError('Select at least one ticket tier to proceed.');
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      if (selectedGateway === 'cashfree') {
        await launchCashfreeCheckout();
        return;
      }

      const order = await createRazorpayOrder(
        activeEvent.id,
        selectedItems.map((i) => ({ tierId: i.tier.id, quantity: i.quantity }))
      );

      if (order.mode === 'test') {
        setPendingTestOrder(order);
        setProcessing(false);
        return;
      }

      launchHostedRazorpay(order);
    } catch (err) {
      setProcessing(false);
      setError(err instanceof Error ? err.message : 'Payment initialization failed.');
    }
  }

  async function handleInquirySubmit(e: FormEvent) {
    e.preventDefault();
    if (!firebaseUser || !profile) {
      onRequireAuth();
      return;
    }
    setError(null);
    try {
      const safeName = (profile.name?.trim() || 'Member').slice(0, FIELD_LIMITS.NAME_MAX);
      const safeLeadName = safeName.length >= 2 ? safeName : 'Member';
      await addDoc(collection(db, 'leads'), {
        userId: firebaseUser.uid,
        organizerId: activeEvent.organizerId,
        name: safeLeadName,
        email: (profile.email?.trim() || firebaseUser.email || 'user@evently.app').slice(0, 160),
        ...(inquiryPhone.trim() ? { phone: inquiryPhone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) } : {}),
        ...(inquiryOrg.trim() ? { organization: inquiryOrg.trim().slice(0, FIELD_LIMITS.ORG_MAX) } : {}),
        source: 'INQUIRY',
        eventId: activeEvent.id,
        eventTitle: activeEvent.title.slice(0, FIELD_LIMITS.TITLE_MAX),
        interestCategory: activeEvent.category.slice(0, FIELD_LIMITS.CATEGORY_MAX),
        totalValue: 0,
        createdAt: serverTimestamp(),
      });
      setInquirySent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit inquiry.');
      handleFirestoreError(err, OperationType.CREATE, 'leads');
    }
  }

  const availableGateways = paymentConfig?.availableGateways ?? [];
  const noGatewayConfigured = !configLoading && paymentConfig !== null && !paymentConfig.configured;
  const activeGatewayLabel = selectedGateway === 'cashfree' ? 'Cashfree' : 'Razorpay';

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-detail-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col border border-white/30 bg-[#111111] overflow-hidden">
        {/* Persistent Top Action Bar */}
        <div className="shrink-0 flex items-center justify-between border-b border-white/15 bg-black px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-white/85 hover:text-white uppercase cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Events
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close event details"
            className="p-1.5 text-white/70 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Modal Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Banner Header */}
          <div className="relative aspect-[21/9] w-full bg-black border-b border-white/15">
            <img
              src={activeEvent.bannerImage}
              alt={activeEvent.title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#111111] via-black/40 to-transparent" />
          </div>

          <div className="p-6 sm:p-8">
            {confirmedBookingId ? (
              <div className="py-10 text-center space-y-5">
                <CheckCircle2 className="mx-auto h-12 w-12 text-[#16A34A]" />
                <div>
                  <p className="text-xs font-semibold tracking-[0.2em] text-white/60 uppercase">
                    Payment Verified · Passes Issued
                  </p>
                  <h3 className="font-display mt-2 text-3xl font-bold text-white">Booking Confirmed</h3>
                  <p className="mt-2 font-mono text-xs text-white/60">Order Reference: {confirmedBookingId}</p>
                </div>
                <p className="mx-auto max-w-md text-sm text-white/75">
                  Your cryptographically signed QR tickets are ready in your digital wallet and synced live for gate entry.
                </p>
                <div className="pt-2 flex flex-wrap justify-center gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedBookingId(null);
                      onClose();
                      onGoToWallet();
                    }}
                    className="border border-white bg-white px-8 py-4 text-xs font-semibold tracking-wider text-black uppercase hover:bg-white/90 cursor-pointer"
                  >
                    Open My Passes
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                {/* Left: Event Editorial Context */}
                <div className="lg:col-span-7 space-y-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-white/65">
                    <span>{activeEvent.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatEventDate(activeEvent.date)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeEvent.time}</span>
                  </div>

                  <h2 id="event-detail-title" className="font-display text-3xl sm:text-4xl font-bold text-white">
                    {activeEvent.title}
                  </h2>

                  <div className="border-y border-white/15 py-4 text-sm text-white/75 space-y-1">
                    <p>
                      <span className="text-white/45 uppercase text-xs tracking-wider mr-2">Venue</span>
                      {activeEvent.venue}
                    </p>
                    <p>
                      <span className="text-white/45 uppercase text-xs tracking-wider mr-2">Host</span>
                      {activeEvent.organizerName}
                    </p>
                  </div>

                  <p className="text-sm leading-relaxed text-white/80 whitespace-pre-line">
                    {activeEvent.description}
                  </p>

                  {/* Corporate / VIP Lead Inquiry */}
                  <div className="pt-2">
                    {!showInquiry ? (
                      <button
                        type="button"
                        onClick={() => setShowInquiry(true)}
                        className="text-xs font-semibold tracking-wider text-white/70 underline underline-offset-4 hover:text-white uppercase cursor-pointer"
                      >
                        Request Group or Corporate Pass Inquiry
                      </button>
                    ) : inquirySent ? (
                      <p className="border border-white/25 bg-black p-4 text-xs text-white">
                        Inquiry logged in real time. Our concierge team will reach out via your registered email.
                      </p>
                    ) : (
                      <form onSubmit={handleInquirySubmit} className="border border-white/20 bg-black p-4 space-y-3">
                        <p className="text-xs font-semibold tracking-wider text-white uppercase">
                          Concierge Lead Inquiry
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="tel"
                            required
                            maxLength={FIELD_LIMITS.PHONE_MAX}
                            value={inquiryPhone}
                            onChange={(e) => setInquiryPhone(e.target.value)}
                            placeholder="Contact Phone"
                            className="border border-white/25 bg-[#111111] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                          />
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.ORG_MAX}
                            value={inquiryOrg}
                            onChange={(e) => setInquiryOrg(e.target.value)}
                            placeholder="Company / Group Name"
                            className="border border-white/25 bg-[#111111] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                          />
                        </div>
                        <button
                          type="submit"
                          className="border border-white/40 bg-black px-4 py-2 text-xs font-semibold text-white uppercase hover:bg-[#111111] cursor-pointer"
                        >
                          Submit Inquiry
                        </button>
                      </form>
                    )}
                  </div>
                </div>

                {/* Right: Multi-Tier Ticket Selection & Dual-Gateway Checkout */}
                <div className="lg:col-span-5 border border-white/20 bg-black p-6 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
                      Select Passes
                    </p>
                    <div className="mt-4 space-y-3">
                      {activeEvent.ticketTiers.map((tier) => {
                        const remaining = Math.max(0, tier.capacity - tier.soldCount);
                        const qty = quantities[tier.id] || 0;
                        return (
                          <div
                            key={tier.id}
                            className="flex items-center justify-between gap-4 border border-[#374151] bg-[#111111] p-4"
                          >
                            <div>
                              <p className="text-sm font-semibold text-white">{tier.name}</p>
                              <p className="mt-0.5 font-mono text-xs text-white/75 tabular-nums">
                                {formatINR(tier.price)}
                              </p>
                              <p className="mt-1 font-mono text-[11px] text-white/50 tabular-nums">
                                {remaining} of {tier.capacity} left
                              </p>
                            </div>

                            <div className="flex items-center border border-white/25 bg-black">
                              <button
                                type="button"
                                onClick={() => adjustQty(tier.id, -1, remaining)}
                                disabled={qty === 0}
                                aria-label={`Decrease ${tier.name} quantity`}
                                className="p-2.5 text-white/80 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-8 text-center font-mono text-xs font-semibold tabular-nums">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => adjustQty(tier.id, 1, remaining)}
                                disabled={qty >= remaining}
                                aria-label={`Increase ${tier.name} quantity`}
                                className="p-2.5 text-white/80 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-6 border-t border-white/15 pt-5 space-y-4">
                    {/* Payment Gateway Selector */}
                    {availableGateways.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold tracking-[0.2em] text-white/55 uppercase">
                          Payment Gateway
                        </p>
                        <div className={`grid gap-2 ${availableGateways.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          {availableGateways.map((gw) => {
                            const isSelected = selectedGateway === gw;
                            const modeText =
                              gw === 'cashfree'
                                ? paymentConfig?.cashfree.mode === 'production'
                                  ? 'LIVE'
                                  : 'SANDBOX'
                                : paymentConfig?.razorpay.mode === 'live'
                                ? 'LIVE'
                                : 'TEST';
                            return (
                              <button
                                key={gw}
                                type="button"
                                onClick={() => {
                                  setError(null);
                                  setSelectedGateway(gw);
                                }}
                                className={`border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'border-white bg-[#111111] text-white'
                                    : 'border-white/20 bg-black text-white/60 hover:border-white/45 hover:text-white'
                                }`}
                              >
                                <span className="block text-xs font-semibold uppercase tracking-wider">
                                  {gw === 'cashfree' ? 'Cashfree' : 'Razorpay'}
                                </span>
                                <span className="mt-0.5 block font-mono text-[10px] text-white/50">
                                  {modeText} · UPI / CARDS
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {noGatewayConfigured && (
                      <div className="border border-white/25 bg-[#111111] p-3 text-[11px] text-white/75">
                        Configure Cashfree (`CASHFREE_CLIENT_ID` / `CASHFREE_CLIENT_SECRET`) or Razorpay keys in your environment to enable checkout.
                      </div>
                    )}

                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-semibold tracking-wider text-white/60 uppercase">
                        Total Payable
                      </span>
                      <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                        {formatINR(totalAmount)}
                      </span>
                    </div>

                    {error && (
                      <div className="border border-[#E5484D] bg-[#111111] p-3 text-xs text-[#E5484D]" role="alert">
                        {error}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleCheckout}
                      disabled={processing || totalAmount <= 0 || (Boolean(firebaseUser) && noGatewayConfigured)}
                      className="w-full border border-white bg-white py-4 text-xs font-semibold tracking-wider text-black uppercase transition-colors duration-150 hover:bg-white/90 disabled:opacity-40 cursor-pointer"
                    >
                      {processing
                        ? `Initializing ${activeGatewayLabel}...`
                        : firebaseUser
                        ? `Proceed to ${activeGatewayLabel} Checkout`
                        : 'Sign In to Book Passes'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {pendingTestOrder && (
        <RazorpayTestModal
          order={pendingTestOrder}
          onSuccess={(payload) => finalizeRazorpayPayment(payload, pendingTestOrder)}
          onLaunchHostedCheckout={() => {
            const current = pendingTestOrder;
            setPendingTestOrder(null);
            setProcessing(true);
            launchHostedRazorpay(current);
          }}
          onCancel={() => {
            setPendingTestOrder(null);
            setProcessing(false);
          }}
        />
      )}
    </div>
  );
}
