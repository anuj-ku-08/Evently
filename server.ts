import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

interface VerifiedUser {
  uid: string;
  email: string;
}

interface TierRequestItem {
  tierId: string;
  quantity: number;
}

interface FirestoreTierValue {
  mapValue?: {
    fields?: {
      id?: { stringValue?: string };
      name?: { stringValue?: string };
      price?: { integerValue?: string; doubleValue?: number };
      capacity?: { integerValue?: string; doubleValue?: number };
      soldCount?: { integerValue?: string; doubleValue?: number };
    };
  };
}

interface FirestoreEventResponse {
  fields?: {
    title?: { stringValue?: string };
    status?: { stringValue?: string };
    organizerId?: { stringValue?: string };
    ticketTiers?: {
      arrayValue?: {
        values?: FirestoreTierValue[];
      };
    };
  };
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function loadFirebaseConfig(): FirebaseClientConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseClientConfig;
}

const firebaseConfig = loadFirebaseConfig();
const TICKET_SIGNING_SECRET =
  process.env.TICKET_SIGNING_SECRET ||
  crypto.createHash('sha256').update(`${firebaseConfig.projectId}:${firebaseConfig.apiKey}:evently-qr`).digest('hex');

function readFirestoreNum(val?: { integerValue?: string; doubleValue?: number }): number {
  if (!val) return 0;
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (typeof val.integerValue === 'string') return Number(val.integerValue);
  return 0;
}

async function verifyFirebaseIdToken(authHeader?: string): Promise<VerifiedUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { users?: Array<{ localId?: string; email?: string }> };
  const user = data.users?.[0];
  if (!user?.localId) return null;
  return { uid: user.localId, email: user.email || '' };
}

function signTicketToken(payload: {
  tid: string;
  bid: string;
  eid: string;
  uid: string;
  tierId: string;
  iat: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', TICKET_SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyTicketToken(token: string): {
  valid: boolean;
  payload?: { tid: string; bid: string; eid: string; uid: string; tierId: string; iat: number };
} {
  const parts = token.trim().split('.');
  if (parts.length !== 2) return { valid: false };
  const [encoded, sig] = parts;
  if (!encoded || !sig) return { valid: false };

  const expected = crypto.createHmac('sha256', TICKET_SIGNING_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      tid?: string;
      bid?: string;
      eid?: string;
      uid?: string;
      tierId?: string;
      iat?: number;
    };
    if (!parsed.tid || !parsed.bid || !parsed.eid || !parsed.uid || !parsed.tierId) {
      return { valid: false };
    }
    return {
      valid: true,
      payload: {
        tid: parsed.tid,
        bid: parsed.bid,
        eid: parsed.eid,
        uid: parsed.uid,
        tierId: parsed.tierId,
        iat: Number(parsed.iat || 0),
      },
    };
  } catch {
    return { valid: false };
  }
}

function cleanEnv(val?: string): string {
  if (!val) return '';
  return val.trim().replace(/^['"]+|['"]+$/g, '').trim();
}

function isPlaceholderValue(val: string): boolean {
  if (!val) return true;
  if (/^[*•]+$/.test(val)) return true;
  if (/^your_cashfree_/i.test(val) || /^your_razorpay_/i.test(val)) return true;
  return false;
}

function getRazorpayCredentials(): { keyId: string; keySecret: string; mode: 'test' | 'live' } | null {
  const rawMode = cleanEnv(process.env.RAZORPAY_MODE).toLowerCase();
  const modeEnv = rawMode === 'live' || rawMode === 'test' ? rawMode : 'auto';
  const liveKeyId = cleanEnv(process.env.RAZORPAY_KEY_ID);
  const liveKeySecret = cleanEnv(process.env.RAZORPAY_KEY_SECRET);
  const testKeyId = cleanEnv(process.env.RAZORPAY_TEST_KEY_ID);
  const testKeySecret = cleanEnv(process.env.RAZORPAY_TEST_KEY_SECRET);

  if (modeEnv === 'live') {
    if (!liveKeyId || !liveKeySecret) return null;
    return { keyId: liveKeyId, keySecret: liveKeySecret, mode: 'live' };
  }

  if (modeEnv === 'test') {
    if (testKeyId && testKeySecret) {
      return { keyId: testKeyId, keySecret: testKeySecret, mode: 'test' };
    }
    if (liveKeyId && liveKeySecret && liveKeyId.startsWith('rzp_test_')) {
      return { keyId: liveKeyId, keySecret: liveKeySecret, mode: 'test' };
    }
    return null;
  }

  // Auto mode: prefer Live keys if explicitly rzp_live_*, otherwise use Test keys
  if (liveKeyId && liveKeySecret && liveKeyId.startsWith('rzp_live_')) {
    return { keyId: liveKeyId, keySecret: liveKeySecret, mode: 'live' };
  }
  if (testKeyId && testKeySecret) {
    return { keyId: testKeyId, keySecret: testKeySecret, mode: 'test' };
  }
  if (liveKeyId && liveKeySecret) {
    return {
      keyId: liveKeyId,
      keySecret: liveKeySecret,
      mode: liveKeyId.startsWith('rzp_test_') ? 'test' : 'live',
    };
  }
  return null;
}

function getCashfreeCredentials(): {
  clientId: string;
  clientSecret: string;
  mode: 'sandbox' | 'production';
  baseUrl: string;
  apiVersion: string;
} | null {
  const rawEnv = cleanEnv(process.env.CASHFREE_ENV || process.env.CASHFREE_MODE).toLowerCase();
  const modeEnv = rawEnv === 'sandbox' || rawEnv === 'test' ? 'sandbox' : rawEnv === 'production' || rawEnv === 'live' ? 'production' : 'auto';
  const apiVersion = cleanEnv(process.env.CASHFREE_API_VERSION) || '2023-08-01';

  const liveClientId = cleanEnv(process.env.CASHFREE_CLIENT_ID || process.env.CASHFREE_APP_ID);
  const liveClientSecret = cleanEnv(process.env.CASHFREE_CLIENT_SECRET || process.env.CASHFREE_SECRET_KEY);
  const testClientId = cleanEnv(process.env.CASHFREE_TEST_CLIENT_ID || process.env.CASHFREE_SANDBOX_CLIENT_ID);
  const testClientSecret = cleanEnv(process.env.CASHFREE_TEST_CLIENT_SECRET || process.env.CASHFREE_SANDBOX_CLIENT_SECRET);

  const hasLive = !isPlaceholderValue(liveClientId) && !isPlaceholderValue(liveClientSecret);
  const hasTest = !isPlaceholderValue(testClientId) && !isPlaceholderValue(testClientSecret);

  const makeCreds = (clientId: string, clientSecret: string, mode: 'sandbox' | 'production') => ({
    clientId,
    clientSecret,
    mode,
    baseUrl: mode === 'sandbox' ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg',
    apiVersion,
  });

  if (modeEnv === 'production') {
    if (!hasLive) return null;
    return makeCreds(liveClientId, liveClientSecret, 'production');
  }

  if (modeEnv === 'sandbox') {
    if (hasTest) return makeCreds(testClientId, testClientSecret, 'sandbox');
    if (hasLive) return makeCreds(liveClientId, liveClientSecret, 'sandbox');
    return null;
  }

  // Auto mode: detect Cashfree TEST prefix keys or prefer production keys when configured
  if (hasLive) {
    const inferredMode = /^TEST/i.test(liveClientId) ? 'sandbox' : 'production';
    return makeCreds(liveClientId, liveClientSecret, inferredMode);
  }
  if (hasTest) {
    return makeCreds(testClientId, testClientSecret, 'sandbox');
  }
  return null;
}

async function fetchAuthoritativeEvent(eventId: string, idToken: string) {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/events/${encodeURIComponent(eventId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as FirestoreEventResponse;
}

async function validateAuthoritativeOrder(eventId: string, items: TierRequestItem[], idToken: string) {
  const eventDoc = await fetchAuthoritativeEvent(eventId, idToken);
  if (!eventDoc?.fields) {
    return { ok: false as const, status: 404, message: 'Event not found.' };
  }

  if (eventDoc.fields.status?.stringValue !== 'PUBLISHED') {
    return { ok: false as const, status: 400, message: 'Event is not open for bookings.' };
  }

  const rawTiers = eventDoc.fields.ticketTiers?.arrayValue?.values || [];
  const tierMap = new Map<string, { id: string; name: string; price: number; remaining: number }>();

  for (const entry of rawTiers) {
    const f = entry.mapValue?.fields;
    const id = f?.id?.stringValue;
    if (!id) continue;
    const capacity = readFirestoreNum(f?.capacity);
    const soldCount = readFirestoreNum(f?.soldCount);
    tierMap.set(id, {
      id,
      name: f?.name?.stringValue || 'Pass',
      price: readFirestoreNum(f?.price),
      remaining: Math.max(0, capacity - soldCount),
    });
  }

  let totalAmount = 0;
  const verifiedItems: Array<{ tierId: string; tierName: string; quantity: number; unitPrice: number }> = [];

  for (const item of items) {
    const qty = Math.floor(Number(item.quantity));
    if (!item.tierId || qty <= 0 || qty > 20) {
      return { ok: false as const, status: 400, message: 'Invalid ticket quantity requested.' };
    }
    const tier = tierMap.get(item.tierId);
    if (!tier) {
      return { ok: false as const, status: 404, message: `Ticket tier ${item.tierId} not found.` };
    }
    if (qty > tier.remaining) {
      return {
        ok: false as const,
        status: 409,
        message: `Only ${tier.remaining} tickets remaining in ${tier.name}.`,
      };
    }
    totalAmount += tier.price * qty;
    verifiedItems.push({
      tierId: tier.id,
      tierName: tier.name,
      quantity: qty,
      unitPrice: tier.price,
    });
  }

  if (totalAmount <= 0) {
    return { ok: false as const, status: 400, message: 'Total payable amount must be greater than zero INR.' };
  }

  return {
    ok: true as const,
    totalAmount,
    eventTitle: eventDoc.fields.title?.stringValue || 'Event',
    verifiedItems,
  };
}

function mintSignedTickets(params: {
  bookingId: string;
  eventId: string;
  userId: string;
  items: Array<{ tierId: string; tierName: string; quantity: number }>;
}) {
  const issuedTickets: Array<{
    ticketId: string;
    tierId: string;
    tierName: string;
    qrCodeToken: string;
  }> = [];

  const now = Date.now();
  for (const item of params.items) {
    const qty = Math.max(0, Math.min(20, Math.floor(Number(item.quantity))));
    for (let i = 0; i < qty; i += 1) {
      const ticketId = `tkt_${crypto.randomBytes(10).toString('hex')}`;
      const qrCodeToken = signTicketToken({
        tid: ticketId,
        bid: params.bookingId,
        eid: params.eventId,
        uid: params.userId,
        tierId: item.tierId,
        iat: now,
      });
      issuedTickets.push({
        ticketId,
        tierId: item.tierId,
        tierName: item.tierName,
        qrCodeToken,
      });
    }
  }
  return issuedTickets;
}

function sanitizePhone(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return '9999999999';
}

function resolveReturnOrigin(req: Request, clientOrigin?: string): string {
  if (clientOrigin && /^https?:\/\/[a-zA-Z0-9._:-]+$/.test(clientOrigin.trim())) {
    return clientOrigin.trim().replace(/\/+$/, '');
  }
  const forwardedProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.protocol;
  const host = req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

async function startServer() {
  const app = express();

  // Webhook routes MUST receive raw body for HMAC-SHA256 verification before express.json()
  app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), (req: Request, res: Response) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      return res.status(503).json({ success: false, error: 'RAZORPAY_WEBHOOK_SECRET_NOT_CONFIGURED' });
    }
    const signature = req.header('x-razorpay-signature');
    if (!signature || !Buffer.isBuffer(req.body)) {
      return res.status(400).json({ success: false, error: 'INVALID_WEBHOOK_PAYLOAD' });
    }

    const expected = crypto.createHmac('sha256', webhookSecret).update(req.body).digest('hex');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(400).json({ success: false, error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    try {
      const event = JSON.parse(req.body.toString('utf-8')) as { event?: string };
      return res.status(200).json({ success: true, received: event.event || 'acknowledged' });
    } catch {
      return res.status(400).json({ success: false, error: 'MALFORMED_WEBHOOK_JSON' });
    }
  });

  app.post('/api/payments/cashfree/webhook', express.raw({ type: 'application/json' }), (req: Request, res: Response) => {
    const creds = getCashfreeCredentials();
    if (!creds) {
      return res.status(503).json({ success: false, error: 'CASHFREE_NOT_CONFIGURED' });
    }
    const signature = req.header('x-webhook-signature');
    const timestamp = req.header('x-webhook-timestamp');
    if (!signature || !timestamp || !Buffer.isBuffer(req.body)) {
      return res.status(400).json({ success: false, error: 'INVALID_WEBHOOK_PAYLOAD' });
    }

    const signedPayload = `${timestamp}${req.body.toString('utf-8')}`;
    const expected = crypto.createHmac('sha256', creds.clientSecret).update(signedPayload).digest('base64');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(400).json({ success: false, error: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    try {
      const event = JSON.parse(req.body.toString('utf-8')) as { type?: string };
      return res.status(200).json({ success: true, received: event.type || 'acknowledged' });
    } catch {
      return res.status(400).json({ success: false, error: 'MALFORMED_WEBHOOK_JSON' });
    }
  });

  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const rzpCreds = getRazorpayCredentials();
    const cfCreds = getCashfreeCredentials();
    res.json({
      ok: true,
      razorpayConfigured: Boolean(rzpCreds),
      razorpayMode: rzpCreds?.mode || null,
      cashfreeConfigured: Boolean(cfCreds),
      cashfreeMode: cfCreds?.mode || null,
      envCheck: {
        razorpayModeEnv: cleanEnv(process.env.RAZORPAY_MODE) || 'auto',
        hasTestKeyId: Boolean(cleanEnv(process.env.RAZORPAY_TEST_KEY_ID)),
        hasTestKeySecret: Boolean(cleanEnv(process.env.RAZORPAY_TEST_KEY_SECRET)),
        hasLiveKeyId: Boolean(cleanEnv(process.env.RAZORPAY_KEY_ID)),
        hasLiveKeySecret: Boolean(cleanEnv(process.env.RAZORPAY_KEY_SECRET)),
        cashfreeEnv: cleanEnv(process.env.CASHFREE_ENV || process.env.CASHFREE_MODE) || 'auto',
        hasCashfreeTestKeys: Boolean(cleanEnv(process.env.CASHFREE_TEST_CLIENT_ID) && cleanEnv(process.env.CASHFREE_TEST_CLIENT_SECRET)),
        hasCashfreeLiveKeys: Boolean(cleanEnv(process.env.CASHFREE_CLIENT_ID || process.env.CASHFREE_APP_ID) && cleanEnv(process.env.CASHFREE_CLIENT_SECRET || process.env.CASHFREE_SECRET_KEY)),
      },
    });
  });

  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const rzpCreds = getRazorpayCredentials();
    const cfCreds = getCashfreeCredentials();
    const availableGateways: Array<'cashfree' | 'razorpay'> = [];
    if (cfCreds) availableGateways.push('cashfree');
    if (rzpCreds) availableGateways.push('razorpay');

    const defaultGateway: 'cashfree' | 'razorpay' | null =
      cfCreds?.mode === 'production'
        ? 'cashfree'
        : rzpCreds?.mode === 'live'
        ? 'razorpay'
        : availableGateways[0] || null;

    res.json({
      configured: availableGateways.length > 0,
      mode: rzpCreds?.mode || null,
      keyId: rzpCreds?.keyId || null,
      currency: 'INR',
      defaultGateway,
      availableGateways,
      razorpay: {
        configured: Boolean(rzpCreds),
        mode: rzpCreds?.mode || null,
        keyId: rzpCreds?.keyId || null,
      },
      cashfree: {
        configured: Boolean(cfCreds),
        mode: cfCreds?.mode || null,
        apiVersion: cfCreds?.apiVersion || '2023-08-01',
      },
    });
  });

  app.post('/api/payments/create-order', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseIdToken(req.header('authorization'));
      if (!user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }

      const creds = getRazorpayCredentials();
      if (!creds) {
        return res.status(503).json({
          success: false,
          code: 'RAZORPAY_NOT_CONFIGURED',
          message:
            'Razorpay API keys (RAZORPAY_TEST_KEY_ID / RAZORPAY_TEST_KEY_SECRET or RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) must be configured in environment variables.',
        });
      }

      const { eventId, items } = req.body as { eventId?: string; items?: TierRequestItem[] };
      if (!eventId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Valid eventId and ticket items are required.' });
      }

      const idToken = req.header('authorization')!.slice(7).trim();
      const validation = await validateAuthoritativeOrder(eventId, items, idToken);
      if (!validation.ok) {
        return res.status(validation.status).json({ success: false, message: validation.message });
      }
      const { totalAmount, eventTitle, verifiedItems } = validation;

      if (/^[*•]+$/.test(creds.keySecret)) {
        return res.status(503).json({
          success: false,
          code: 'RAZORPAY_MASKED_SECRET',
          message:
            'Your Razorpay Key Secret is set to masked asterisks (***). Regenerate the Test Key in Razorpay Dashboard (Test Mode → Account & Settings → API Keys) and paste the real alphanumeric secret into Render.',
        });
      }

      const authBasic = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authBasic}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Math.round(totalAmount * 100),
          currency: 'INR',
          receipt: `evt_${eventId.slice(0, 12)}_${Date.now()}`,
          notes: {
            eventId,
            userId: user.uid,
          },
        }),
      });

      const rzpBody = (await rzpRes.json()) as {
        id?: string;
        amount?: number;
        currency?: string;
        error?: { description?: string };
      };

      if (!rzpRes.ok || !rzpBody.id) {
        const rawMsg = rzpBody.error?.description || 'Failed to create Razorpay order.';
        const friendlyMsg =
          rzpRes.status === 401 || rawMsg.toLowerCase().includes('authentication failed')
            ? `Razorpay authentication failed for ${creds.keyId} (${creds.mode} mode). Verify your Razorpay Key Secret matches this Key ID in Razorpay Dashboard (click Regenerate Test Key if needed).`
            : rawMsg;
        return res.status(502).json({
          success: false,
          message: friendlyMsg,
        });
      }

      return res.status(201).json({
        success: true,
        mode: creds.mode,
        orderId: rzpBody.id,
        amount: rzpBody.amount,
        currency: rzpBody.currency || 'INR',
        keyId: creds.keyId,
        totalAmount,
        eventTitle,
        verifiedItems,
      });
    } catch (err) {
      console.error('create-order error:', err);
      return res.status(500).json({ success: false, message: 'Unable to initialize payment order.' });
    }
  });

  app.post('/api/payments/cashfree/create-order', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseIdToken(req.header('authorization'));
      if (!user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }

      const creds = getCashfreeCredentials();
      if (!creds) {
        return res.status(503).json({
          success: false,
          code: 'CASHFREE_NOT_CONFIGURED',
          message:
            'Cashfree API credentials (CASHFREE_CLIENT_ID / CASHFREE_CLIENT_SECRET or CASHFREE_TEST_CLIENT_ID / CASHFREE_TEST_CLIENT_SECRET) must be configured in environment variables.',
        });
      }

      const { eventId, items, customerName, customerPhone, returnOrigin } = req.body as {
        eventId?: string;
        items?: TierRequestItem[];
        customerName?: string;
        customerPhone?: string;
        returnOrigin?: string;
      };
      if (!eventId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Valid eventId and ticket items are required.' });
      }

      const idToken = req.header('authorization')!.slice(7).trim();
      const validation = await validateAuthoritativeOrder(eventId, items, idToken);
      if (!validation.ok) {
        return res.status(validation.status).json({ success: false, message: validation.message });
      }
      const { totalAmount, eventTitle, verifiedItems } = validation;

      const safeOrderId = `cf_${eventId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10)}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const origin = resolveReturnOrigin(req, returnOrigin);
      const safeCustomerId = user.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'attendee';
      const safeCustomerName = (customerName || user.email.split('@')[0] || 'Evently Attendee').trim().slice(0, 80);

      const cfRes = await fetch(`${creds.baseUrl}/orders`, {
        method: 'POST',
        headers: {
          'x-client-id': creds.clientId,
          'x-client-secret': creds.clientSecret,
          'x-api-version': creds.apiVersion,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order_id: safeOrderId,
          order_amount: Number(totalAmount.toFixed(2)),
          order_currency: 'INR',
          customer_details: {
            customer_id: safeCustomerId,
            customer_name: safeCustomerName,
            customer_email: user.email || 'attendee@evently.app',
            customer_phone: sanitizePhone(customerPhone),
          },
          order_meta: {
            return_url: `${origin}/?cf_order_id={order_id}`,
          },
          order_note: `Evently Pass Booking - ${eventTitle}`.slice(0, 200),
        }),
      });

      const cfBody = (await cfRes.json()) as {
        order_id?: string;
        payment_session_id?: string;
        order_amount?: number;
        order_currency?: string;
        message?: string;
        type?: string;
      };

      if (!cfRes.ok || !cfBody.payment_session_id || !cfBody.order_id) {
        const msg = cfBody.message || 'Failed to initialize Cashfree payment order.';
        return res.status(cfRes.status === 401 || cfRes.status === 403 ? 502 : 400).json({
          success: false,
          message:
            cfRes.status === 401 || cfRes.status === 403
              ? `Cashfree authentication failed (${creds.mode} mode). Verify your Cashfree App ID and Secret Key match ${creds.mode} environment.`
              : msg,
        });
      }

      return res.status(201).json({
        success: true,
        gateway: 'cashfree',
        mode: creds.mode,
        orderId: cfBody.order_id,
        paymentSessionId: cfBody.payment_session_id,
        amount: Math.round(totalAmount * 100),
        totalAmount,
        currency: cfBody.order_currency || 'INR',
        eventTitle,
        verifiedItems,
      });
    } catch (err) {
      console.error('cashfree create-order error:', err);
      return res.status(500).json({ success: false, message: 'Unable to initialize Cashfree order.' });
    }
  });

  // Test-only payment authorization (strictly rejected in Live mode)
  app.post('/api/payments/test-authorize', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseIdToken(req.header('authorization'));
      if (!user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }

      const creds = getRazorpayCredentials();
      if (!creds || creds.mode !== 'test' || !creds.keyId.startsWith('rzp_test_')) {
        return res.status(403).json({
          success: false,
          message: 'Test payment authorization is only permitted when rzp_test_ credentials are active.',
        });
      }

      const { razorpayOrderId, method, outcome } = req.body as {
        razorpayOrderId?: string;
        method?: string;
        outcome?: 'success' | 'failure';
      };

      if (!razorpayOrderId) {
        return res.status(400).json({ success: false, message: 'razorpayOrderId is required.' });
      }

      if (outcome === 'failure') {
        return res.status(402).json({
          success: false,
          code: 'TEST_PAYMENT_FAILED',
          message: `Simulated ${method || 'Razorpay'} payment failure. No charge was made.`,
        });
      }

      const razorpayPaymentId = `pay_test_${crypto.randomBytes(8).toString('hex')}`;
      const razorpaySignature = crypto
        .createHmac('sha256', creds.keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      return res.json({
        success: true,
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: razorpaySignature,
      });
    } catch (err) {
      console.error('test-authorize error:', err);
      return res.status(500).json({ success: false, message: 'Unable to authorize test payment.' });
    }
  });

  app.post('/api/payments/verify', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseIdToken(req.header('authorization'));
      if (!user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }

      const creds = getRazorpayCredentials();
      if (!creds) {
        return res.status(503).json({
          success: false,
          code: 'RAZORPAY_NOT_CONFIGURED',
          message: 'Live Razorpay API keys are not configured.',
        });
      }

      const {
        bookingId,
        eventId,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        items,
      } = req.body as {
        bookingId?: string;
        eventId?: string;
        razorpayOrderId?: string;
        razorpayPaymentId?: string;
        razorpaySignature?: string;
        items?: Array<{ tierId: string; tierName: string; quantity: number }>;
      };

      if (!bookingId || !eventId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !Array.isArray(items)) {
        return res.status(400).json({ success: false, message: 'Missing payment verification parameters.' });
      }

      const expectedSig = crypto
        .createHmac('sha256', creds.keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      const sigBuf = Buffer.from(razorpaySignature);
      const expBuf = Buffer.from(expectedSig);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(400).json({ success: false, message: 'Razorpay payment signature verification failed.' });
      }

      const issuedTickets = mintSignedTickets({
        bookingId,
        eventId,
        userId: user.uid,
        items,
      });

      return res.json({ success: true, verified: true, issuedTickets });
    } catch (err) {
      console.error('verify payment error:', err);
      return res.status(500).json({ success: false, message: 'Payment verification error.' });
    }
  });

  app.post('/api/payments/cashfree/verify', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseIdToken(req.header('authorization'));
      if (!user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }

      const creds = getCashfreeCredentials();
      if (!creds) {
        return res.status(503).json({
          success: false,
          code: 'CASHFREE_NOT_CONFIGURED',
          message: 'Cashfree API credentials are not configured.',
        });
      }

      const { bookingId, eventId, cashfreeOrderId, items } = req.body as {
        bookingId?: string;
        eventId?: string;
        cashfreeOrderId?: string;
        items?: Array<{ tierId: string; tierName: string; quantity: number }>;
      };

      if (!bookingId || !eventId || !cashfreeOrderId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Missing Cashfree verification parameters.' });
      }

      const orderRes = await fetch(`${creds.baseUrl}/orders/${encodeURIComponent(cashfreeOrderId)}`, {
        headers: {
          'x-client-id': creds.clientId,
          'x-client-secret': creds.clientSecret,
          'x-api-version': creds.apiVersion,
        },
      });

      const orderData = (await orderRes.json()) as {
        order_id?: string;
        order_status?: string;
        order_amount?: number;
        message?: string;
      };

      if (!orderRes.ok || !orderData.order_id) {
        return res.status(502).json({
          success: false,
          message: orderData.message || 'Unable to verify order with Cashfree.',
        });
      }

      if (orderData.order_status !== 'PAID') {
        return res.status(402).json({
          success: false,
          orderStatus: orderData.order_status || 'PENDING',
          message: `Cashfree order is currently ${orderData.order_status || 'not paid'}.`,
        });
      }

      let cfPaymentId = `cf_paid_${cashfreeOrderId.slice(0, 40)}`;
      try {
        const payRes = await fetch(`${creds.baseUrl}/orders/${encodeURIComponent(cashfreeOrderId)}/payments`, {
          headers: {
            'x-client-id': creds.clientId,
            'x-client-secret': creds.clientSecret,
            'x-api-version': creds.apiVersion,
          },
        });
        if (payRes.ok) {
          const payments = (await payRes.json()) as Array<{
            cf_payment_id?: string | number;
            payment_status?: string;
          }>;
          const successPay = Array.isArray(payments)
            ? payments.find((p) => p.payment_status === 'SUCCESS') || payments[0]
            : null;
          if (successPay?.cf_payment_id) {
            cfPaymentId = `cf_${String(successPay.cf_payment_id)}`;
          }
        }
      } catch {
        // Non-blocking fallback when Cashfree order_status is already confirmed PAID
      }

      const cashfreeSignature = crypto
        .createHmac('sha256', TICKET_SIGNING_SECRET)
        .update(`${cashfreeOrderId}|${cfPaymentId}|cashfree`)
        .digest('hex');

      const issuedTickets = mintSignedTickets({
        bookingId,
        eventId,
        userId: user.uid,
        items,
      });

      return res.json({
        success: true,
        verified: true,
        gateway: 'cashfree',
        cashfreeOrderId,
        cashfreePaymentId: cfPaymentId,
        cashfreeSignature,
        issuedTickets,
      });
    } catch (err) {
      console.error('verify cashfree error:', err);
      return res.status(500).json({ success: false, message: 'Cashfree payment verification error.' });
    }
  });

  app.post('/api/verify/validate-token', async (req: Request, res: Response) => {
    const user = await verifyFirebaseIdToken(req.header('authorization'));
    if (!user) {
      return res.status(401).json({ valid: false, message: 'Authentication required.' });
    }

    const { qrCodeToken } = req.body as { qrCodeToken?: string };
    if (!qrCodeToken || typeof qrCodeToken !== 'string') {
      return res.status(400).json({ valid: false, message: 'QR token is required.' });
    }

    const result = verifyTicketToken(qrCodeToken);
    if (!result.valid || !result.payload) {
      return res.status(400).json({ valid: false, message: 'Unrecognized or tampered QR signature.' });
    }

    return res.json({ valid: true, payload: result.payload });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Evently server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
