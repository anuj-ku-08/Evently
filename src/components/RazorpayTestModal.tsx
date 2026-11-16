import { useState } from 'react';
import { ArrowLeft, Building2, CreditCard, Smartphone, X } from 'lucide-react';
import { authorizeTestPayment } from '../lib/api';
import type { CreateOrderResponse } from '../lib/api';
import { formatINR } from '../lib/format';

export interface RazorpayCallbackPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayTestModalProps {
  order: CreateOrderResponse;
  onSuccess: (payload: RazorpayCallbackPayload) => Promise<void>;
  onLaunchHostedCheckout: () => void;
  onCancel: () => void;
}

type TestMethod = 'upi' | 'card' | 'netbanking';

export function RazorpayTestModal({
  order,
  onSuccess,
  onLaunchHostedCheckout,
  onCancel,
}: RazorpayTestModalProps) {
  const [method, setMethod] = useState<TestMethod>('upi');
  const [upiId, setUpiId] = useState('success@razorpay');
  const [bank, setBank] = useState('HDFC Bank');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runSimulation(outcome: 'success' | 'failure') {
    setSubmitting(true);
    setError(null);
    try {
      const authPayload = await authorizeTestPayment({
        razorpayOrderId: order.orderId,
        method,
        outcome,
      });
      await onSuccess(authPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulated test payment failed.');
      setSubmitting(false);
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rzp-test-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col border border-white/35 bg-[#111111] overflow-hidden">
        <div className="shrink-0 flex items-center justify-between border-b border-white/15 bg-black px-5 py-3.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-white/80 hover:text-white uppercase cursor-pointer disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <span className="font-mono text-[11px] font-semibold tracking-wider text-[#D97706] uppercase">
            Razorpay Test Mode
          </span>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close test checkout"
            className="p-1 text-white/70 hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="border-b border-white/15 pb-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.2em] text-white/55">
                Sandbox Verification · No Real Charge
              </p>
              <h3 id="rzp-test-title" className="font-display mt-1 text-2xl font-bold text-white">
                {order.eventTitle}
              </h3>
              <p className="mt-1 font-mono text-[11px] text-white/50">{order.orderId}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Amount</p>
              <p className="font-mono text-2xl font-semibold text-white tabular-nums">
                {formatINR(order.totalAmount)}
              </p>
            </div>
          </div>

          {/* Method Tabs */}
          <div className="grid grid-cols-3 border border-white/25 bg-black">
            <button
              type="button"
              onClick={() => {
                setMethod('upi');
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-3 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
                method === 'upi' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              UPI
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('card');
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-3 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
                method === 'card' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              Card
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('netbanking');
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-3 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
                method === 'netbanking' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              NetBanking
            </button>
          </div>

          {/* Method Details */}
          <div className="border border-[#374151] bg-black p-4 space-y-3 text-xs">
            {method === 'upi' && (
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-white/60 mb-1.5">
                  Razorpay Test UPI VPA
                </label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="w-full border border-white/25 bg-[#111111] px-3 py-2.5 font-mono text-xs text-white focus:border-white focus:outline-none"
                />
                <p className="mt-1.5 text-[11px] text-white/50">
                  Standard test VPAs: success@razorpay or failure@razorpay
                </p>
              </div>
            )}

            {method === 'card' && (
              <div className="space-y-2 font-mono">
                <div className="flex justify-between text-white/80">
                  <span className="text-white/50">Test Card</span>
                  <span>4111 1111 1111 1111</span>
                </div>
                <div className="flex justify-between text-white/80">
                  <span className="text-white/50">Expiry / CVV</span>
                  <span>12/30 · 123</span>
                </div>
                <p className="font-sans text-[11px] text-white/50 pt-1">
                  Uses Razorpay domestic test Visa credentials with HMAC-SHA256 verification.
                </p>
              </div>
            )}

            {method === 'netbanking' && (
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-white/60 mb-1.5">
                  Select Test Bank
                </label>
                <select
                  value={bank}
                  onChange={(e) => setBank(e.target.value)}
                  className="w-full border border-white/25 bg-[#111111] px-3 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                >
                  <option value="HDFC Bank">HDFC Bank (Test)</option>
                  <option value="ICICI Bank">ICICI Bank (Test)</option>
                  <option value="State Bank of India">State Bank of India (Test)</option>
                  <option value="Axis Bank">Axis Bank (Test)</option>
                </select>
              </div>
            )}
          </div>

          {error && (
            <div className="border border-[#E5484D] bg-[#E5484D]/10 p-3.5 text-xs text-[#E5484D]" role="alert">
              {error}
            </div>
          )}

          {/* Action Controls */}
          <div className="space-y-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void runSimulation('success')}
              className="w-full border border-white bg-white py-3.5 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 disabled:opacity-40 cursor-pointer"
            >
              {submitting ? 'Verifying Signature...' : 'Simulate Payment Success'}
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void runSimulation('failure')}
              className="w-full border border-[#E5484D]/70 bg-black py-3 text-xs font-semibold uppercase tracking-wider text-[#E5484D] hover:bg-[#E5484D]/10 disabled:opacity-40 cursor-pointer"
            >
              Simulate Payment Failure
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={onLaunchHostedCheckout}
              className="w-full py-2 text-[11px] font-semibold uppercase tracking-wider text-white/70 underline underline-offset-4 hover:text-white cursor-pointer"
            >
              Or Open Official Razorpay Test Popup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
