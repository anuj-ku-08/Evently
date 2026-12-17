import { auth } from './firebase';
import type { BookingItem, PaymentGateway } from '../types/evently';

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const headers = await authHeaders();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T & { message?: string; code?: string };
  if (!res.ok) {
    const err = new Error(data.message || `Request failed (${res.status})`) as Error & { code?: string };
    err.code = data.code;
    throw err;
  }
  return data;
}

export interface PaymentConfigResponse {
  configured: boolean;
  mode: 'test' | 'live' | null;
  keyId: string | null;
  currency: string;
  defaultGateway: PaymentGateway | null;
  availableGateways: PaymentGateway[];
  razorpay: {
    configured: boolean;
    mode: 'test' | 'live' | null;
    keyId: string | null;
  };
  cashfree: {
    configured: boolean;
    mode: 'sandbox' | 'production' | null;
    apiVersion: string;
  };
}

export interface CreateOrderResponse {
  success: boolean;
  mode: 'test' | 'live';
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  totalAmount: number;
  eventTitle: string;
  verifiedItems: BookingItem[];
}

export interface CreateCashfreeOrderResponse {
  success: boolean;
  gateway: 'cashfree';
  mode: 'sandbox' | 'production';
  orderId: string;
  paymentSessionId: string;
  amount: number;
  totalAmount: number;
  currency: string;
  eventTitle: string;
  verifiedItems: BookingItem[];
}

export interface TestAuthorizeResponse {
  success: boolean;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface IssuedTicketToken {
  ticketId: string;
  tierId: string;
  tierName: string;
  qrCodeToken: string;
}

export interface VerifyPaymentResponse {
  success: boolean;
  verified: boolean;
  issuedTickets: IssuedTicketToken[];
}

export interface VerifyCashfreeResponse {
  success: boolean;
  verified: boolean;
  gateway: 'cashfree';
  cashfreeOrderId: string;
  cashfreePaymentId: string;
  cashfreeSignature: string;
  issuedTickets: IssuedTicketToken[];
}

export interface ValidateQrResponse {
  valid: boolean;
  payload?: {
    tid: string;
    bid: string;
    eid: string;
    uid: string;
    tierId: string;
    iat: number;
  };
  message?: string;
}

export async function getPaymentConfig(): Promise<PaymentConfigResponse> {
  const res = await fetch('/api/payments/config');
  if (!res.ok) throw new Error('Unable to check payment configuration.');
  return (await res.json()) as PaymentConfigResponse;
}

export function createRazorpayOrder(eventId: string, items: Array<{ tierId: string; quantity: number }>) {
  return postJson<CreateOrderResponse>('/api/payments/create-order', { eventId, items });
}

export function authorizeTestPayment(payload: {
  razorpayOrderId: string;
  method: 'upi' | 'card' | 'netbanking';
  outcome: 'success' | 'failure';
}) {
  return postJson<TestAuthorizeResponse>('/api/payments/test-authorize', payload);
}

export function verifyRazorpayPayment(payload: {
  bookingId: string;
  eventId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  items: Array<{ tierId: string; tierName: string; quantity: number }>;
}) {
  return postJson<VerifyPaymentResponse>('/api/payments/verify', payload);
}

export function createCashfreeOrder(payload: {
  eventId: string;
  items: Array<{ tierId: string; quantity: number }>;
  customerName?: string;
  customerPhone?: string;
  returnOrigin?: string;
}) {
  return postJson<CreateCashfreeOrderResponse>('/api/payments/cashfree/create-order', payload);
}

export function verifyCashfreeOrder(payload: {
  bookingId: string;
  eventId: string;
  cashfreeOrderId: string;
  items: Array<{ tierId: string; tierName: string; quantity: number }>;
}) {
  return postJson<VerifyCashfreeResponse>('/api/payments/cashfree/verify', payload);
}

export function validateQrToken(qrCodeToken: string) {
  return postJson<ValidateQrResponse>('/api/verify/validate-token', { qrCodeToken });
}
