# Evently

Full-stack event discovery, multi-tier ticketing, dual-gateway payments (**Cashfree PG v3 & Razorpay**), cryptographic QR pass check-in, and real-time lead pipeline platform.

![React](https://img.shields.io/badge/React-19-000000?style=flat-square&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-7-000000?style=flat-square&logo=typescript)
![Vite](https://img.shields.io/badge/Vite-8-000000?style=flat-square&logo=vite)
![Express](https://img.shields.io/badge/Express-4-000000?style=flat-square&logo=express)
![Firebase](https://img.shields.io/badge/Firebase-Firestore-000000?style=flat-square&logo=firebase)
![Payments](https://img.shields.io/badge/Payments-Cashfree_%26_Razorpay-000000?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-000000?style=flat-square)

**Live Demo:** [https://evently-aze5.onrender.com/](https://evently-aze5.onrender.com/)

---

## Table of Contents

- [Overview](#overview)
- [Features by Role](#features-by-role)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
- [Firestore Data Model & Security](#firestore-data-model--security)
- [Dual-Gateway Payment Setup (Cashfree & Razorpay)](#dual-gateway-payment-setup-cashfree--razorpay)
- [API Endpoints Reference](#api-endpoints-reference)
- [Local Development](#local-development)
- [Render Deployment Guide](#render-deployment-guide)
- [QR Verification Flow](#qr-verification-flow)
- [License](#license)

---

## Overview

Evently is built for live conferences, concerts, workshops, and curated gatherings where payment integrity, instant pass issuance, and fast gate verification matter.

- **Server-authoritative pricing & verification**: Ticket totals and remaining capacities are validated server-side against Firestore before creating any payment order, and passes are only minted after cryptographic verification (Razorpay HMAC signature or Cashfree server-to-server order status lookup).
- **Idempotent booking settlement**: Client transactions atomically decrement tier inventory, write `/bookings`, issue signed `/tickets`, and log `/leads`, guarded by deterministic booking IDs (`bkg_<orderId>`) and duplicate-order checks so modal callbacks and redirect returns cannot double-issue tickets.
- **Dual-gateway flexibility**: Run **Cashfree PG v3**, **Razorpay**, or both simultaneously. Checkout dynamically shows whichever gateways are configured on the server.
- **Single-use cryptographic QR passes**: Each ticket embeds an HMAC-SHA256 signed payload verified at the gate via camera scanner (`html5-qrcode`) or manual token check.

---

## Features by Role

| Role | Capabilities |
| :--- | :--- |
| **Attendee** (`ATTENDEE`) | Browse published events, filter by category, submit group/corporate pass inquiries, purchase multi-tier tickets via Cashfree or Razorpay, download QR passes, and inspect order history with gateway labels in the Digital Wallet. |
| **Organizer** (`ORGANIZER`) | Create and publish multi-tier events (up to 8 tiers per event), monitor bookings and revenue, and track event-specific inquiries and conversions in the **Event Leads & Inquiries** tab. |
| **Gate Staff** (`STAFF`) | Scan attendee QR passes live using the device camera, verify HMAC signatures via the backend API, and mark passes as checked in atomically (preventing duplicate entry). |
| **Admin** (`ADMIN`) | Platform-wide **Lead Pipeline** (signups, bookings, inquiries) with CSV export and **Sync Historical Leads** backfill, user role management (with `/admins` marker sync), event moderation, and full Cashfree/Razorpay transaction ledger. |

Also includes KYC/compliance pages (`?page=privacy`, `?page=terms`, `?page=refunds`, `?page=contact`) configured via `VITE_*` environment variables.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide icons, Motion, `qrcode`, `html5-qrcode`
- **Backend**: Node.js 22, Express 4 (`server.ts`, running via `tsx` in dev and `node` in production)
- **Auth & Database**: Firebase Authentication (Email/Password with email verification) & Cloud Firestore (named database via `firebase-applet-config.json`)
- **Payments**: Cashfree Payment Gateway v3 (JS SDK `_modal` + redirect fallback) & Razorpay Checkout (Test/Live + HMAC verification)
- **Security & Tooling**: HMAC-SHA256 ticket signing, raw-body webhook verification with `crypto.timingSafeEqual`, ESLint (`@firebase/eslint-plugin-security-rules`)

---

## System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                       Client SPA (React 19 + Vite)                      │
│  Discovery · Ticket Wallet · Organizer Studio · Staff Scanner · Admin   │
│    Cashfree JS SDK v3 (_modal + ?cf_order_id=) · Razorpay Checkout      │
└────────────────────┬──────────────────────────────────┬─────────────────┘
                     │ Bearer Firebase ID Token         │ Firebase SDK
                     ▼                                  ▼
┌────────────────────────────────────────┐   ┌────────────────────────────┐
│        Express Server (server.ts)      │   │     Firebase Auth & DB     │
│  • Verifies Firebase ID tokens         │   │  • Email/Password Auth     │
│  • Validates event pricing & inventory │   │  • Cloud Firestore         │
│  • Cashfree & Razorpay order/verify    │   │    (users, events,         │
│  • Raw-body HMAC-SHA256 webhooks       │   │     bookings, tickets,     │
│  • Signs & validates QR pass tokens    │   │     leads, admins)         │
│  • Vite middleware (dev) / dist (prod) │   │  • RBAC firestore.rules    │
└────────────────────┬───────────────────┘   └────────────────────────────┘
                     │ Server-to-server HTTPS
                     ▼
     ┌───────────────────────────────────┐
     │  Cashfree PG v3   |   Razorpay    │
     │  Sandbox / Prod   |   Test / Live │
     └───────────────────────────────────┘
```

### Notable Files

- `server.ts` — Express server, Firebase token verification, Cashfree/Razorpay order & verify APIs, webhook handlers, QR token signing/validation, and Vite dev middleware / production static serving.
- `src/lib/api.ts` — Typed frontend client for all `/api/*` endpoints.
- `src/lib/settlement.ts` — Shared idempotent Firestore transaction helper (`settleVerifiedBooking`) and `sessionStorage`/`localStorage` persistence for Cashfree redirect fallback recovery.
- `src/components/EventDetailModal.tsx` — Multi-tier pass selection, dynamic gateway selector, Cashfree `_modal` checkout, Razorpay hosted/test checkout, and corporate inquiry form.
- `src/App.tsx` — Role-aware shell and automatic `?cf_order_id=` Cashfree redirect recovery flow.
- `firebase-blueprint.json` & `firestore.rules` — Synchronized JSON schema blueprint and RBAC Firestore security rules.
- `render.yaml` — Render web service blueprint (Node 22, build/start commands, health check, env vars).
- `public/evently_website_qr.png` & `public/evently_website_qr_card.png` — Printable high-contrast QR code assets for the deployed website.

---

## Firestore Data Model & Security

Evently uses a named Firestore database configured in `firebase-applet-config.json` (`firestoreDatabaseId` must be passed explicitly to `getFirestore(app, firestoreDatabaseId)`).

| Collection | Path | Key Fields | Purpose |
| :--- | :--- | :--- | :--- |
| **Users** | `/users/{userId}` | `uid`, `name`, `email`, `phone?`, `organization?`, `role`, `createdAt`, `updatedAt` | Profile and RBAC role (`ATTENDEE`, `ORGANIZER`, `STAFF`, `ADMIN`). |
| **Admins** | `/admins/{userId}` | `uid`, `grantedBy`, `createdAt` | Trusted marker documents used by security rules for admin checks. |
| **Events** | `/events/{eventId}` | `organizerId`, `organizerName`, `title`, `description`, `bannerImage`, `category`, `venue`, `date`, `time`, `status`, `ticketTiers` (max 8), `checkedInCount` | Draft, published, or cancelled events and tier inventory (`price`, `capacity`, `soldCount`). |
| **Bookings** | `/bookings/{bookingId}` | `userId`, `organizerId`, `eventId`, `eventTitle`, `attendeeName`, `attendeeEmail`, `items`, `totalAmount`, `currency`, `gateway?` (`razorpay` \| `cashfree`), `razorpayOrderId`, `razorpayPaymentId`, `razorpaySignature`, `status` | Verified purchase orders. For Cashfree orders, the `razorpay*` fields store the Cashfree order ID, `cf_payment_id`, and server HMAC proof for backward compatibility with existing records. |
| **Tickets** | `/tickets/{ticketId}` | `bookingId`, `eventId`, `eventTitle`, `eventDate`, `eventVenue`, `organizerId`, `userId`, `attendeeName`, `tierId`, `tierName`, `qrCodeToken`, `isUsed`, `checkedInAt?`, `checkedInBy?` | Individual digital passes with signed QR tokens and single-use check-in state. |
| **Leads** | `/leads/{leadId}` | `userId`, `organizerId?`, `name`, `email`, `phone?`, `organization?`, `source` (`SIGNUP` \| `BOOKING` \| `INQUIRY`), `eventId?`, `eventTitle?`, `interestCategory?`, `totalValue`, `createdAt` | Real-time lead pipeline visible to admins (all leads) and organizers (their event leads). |

### Security Highlights (`firestore.rules`)

- **Default deny**: Global fallback denies all unmatched reads and writes.
- **Strict schema validation**: Every write is checked against exact allowed keys, string lengths, enums, and `request.time` timestamps matching `firebase-blueprint.json`.
- **Role escalation guard**: Self-registration only permits `ATTENDEE` or `ORGANIZER`; `STAFF` and `ADMIN` assignments require an existing admin.
- **PII & ownership isolation**: Attendees only access their own users, bookings, tickets, and leads; organizers see bookings/leads scoped to their `organizerId`; admins have full visibility across collections.
- **Atomic ticket creation**: Creating a `/tickets` document requires `existsAfter` verification on its parent `/bookings` document inside the same transaction.

> [!IMPORTANT]
> Always lint and redeploy `firestore.rules` after any schema or access-control change, and review the rules thoroughly before opening your app to production traffic.

```bash
npx eslint firestore.rules
```

---

## Dual-Gateway Payment Setup (Cashfree & Razorpay)

Evently automatically detects which gateways are configured on startup (`GET /api/payments/config`). If both are configured, attendees can switch between **Cashfree** and **Razorpay** directly in the checkout modal. When `CASHFREE_ENV` / `RAZORPAY_MODE` are set to `auto`, the server prefers production/live keys when present and falls back to sandbox/test credentials.

### 1. Cashfree Payment Gateway (v3)

1. Sign in to the [Cashfree Merchant Dashboard](https://merchant.cashfree.com/) and toggle **Sandbox** (testing) or **Production** (live).
2. Navigate to **Developers → API Keys** and generate an **App ID** and **Secret Key**.
3. Add the variables to `.env` (local) or Render Environment:

   ```env
   # 'auto' | 'sandbox' | 'production'
   CASHFREE_ENV="auto"

   # Sandbox credentials (used when CASHFREE_ENV=sandbox or auto fallback)
   CASHFREE_TEST_CLIENT_ID="your_cashfree_sandbox_app_id"
   CASHFREE_TEST_CLIENT_SECRET="your_cashfree_sandbox_secret"

   # Production credentials (used when CASHFREE_ENV=production or auto)
   CASHFREE_CLIENT_ID="your_cashfree_live_app_id"
   CASHFREE_CLIENT_SECRET="your_cashfree_live_secret"

   # Optional API version (default: 2023-08-01)
   CASHFREE_API_VERSION="2023-08-01"
   ```

4. *(Optional)* Configure a webhook endpoint in Cashfree Dashboard pointing to:
   ```text
   https://<your-domain>/api/payments/cashfree/webhook
   ```
   The backend verifies `x-webhook-signature` and `x-webhook-timestamp` against the raw JSON request body using HMAC-SHA256 Base64 and `CASHFREE_CLIENT_SECRET`.

**How Cashfree checkout works:**
- Opens in-page via Cashfree JS SDK v3 (`redirectTarget: "_modal"`).
- Before opening checkout, Evently stores pending order context in `sessionStorage`/`localStorage`.
- If a bank/UPI 3DS flow triggers a full-page redirect, Cashfree returns to `/?cf_order_id={order_id}`. `App.tsx` automatically verifies the order with `/api/payments/cashfree/verify`, settles the booking idempotently, clears the query parameter, and routes the attendee to **My Passes**.

> [!NOTE]
> In `auto` mode, if `CASHFREE_CLIENT_ID` starts with `TEST`, Evently automatically targets `https://sandbox.cashfree.com/pg`; otherwise it targets `https://api.cashfree.com/pg`.

---

### 2. Razorpay

1. Sign in to the [Razorpay Dashboard](https://dashboard.razorpay.com/) and switch between **Test Mode** and **Live Mode**.
2. Go to **Account & Settings → API Keys** and generate a Key ID and Key Secret (copy the real alphanumeric secret—never masked asterisks).
3. Add the variables to `.env` or Render Environment:

   ```env
   # 'auto' | 'test' | 'live'
   RAZORPAY_MODE="auto"

   # Test Mode credentials
   RAZORPAY_TEST_KEY_ID="rzp_test_your_key_id"
   RAZORPAY_TEST_KEY_SECRET="your_razorpay_test_secret"

   # Live Mode credentials
   RAZORPAY_KEY_ID="rzp_live_or_test_key_id"
   RAZORPAY_KEY_SECRET="your_razorpay_key_secret"

   # Optional Webhook Secret (from Dashboard -> Webhooks)
   RAZORPAY_WEBHOOK_SECRET="your_razorpay_webhook_secret"
   ```

4. *(Optional)* Configure a webhook in Razorpay Dashboard pointing to:
   ```text
   https://<your-domain>/api/payments/webhook
   ```
   The backend verifies `x-razorpay-signature` against the raw JSON request body using HMAC-SHA256 Hex and `RAZORPAY_WEBHOOK_SECRET`.

> [!NOTE]
> When `rzp_test_*` keys are active, checkout opens a quick in-app Razorpay Test Mode simulator (supporting UPI/card/netbanking success & failure paths via `/api/payments/test-authorize`) with an option to launch the official hosted Razorpay test popup. Test authorization is strictly rejected when live keys are active.

---

## API Endpoints Reference

All authenticated routes expect `Authorization: Bearer <firebase-id-token>` verified against Firebase Identity Toolkit. Webhook routes are mounted **before** `express.json()` so they receive raw bodies for exact HMAC verification.

| Method & Path | Auth | Request Body / Headers | Description |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | — | Health check returning gateway readiness flags and non-secret env diagnostics. |
| `GET /api/payments/config` | Public | — | Returns `configured`, `currency`, `defaultGateway`, `availableGateways`, plus `razorpay` and `cashfree` status/mode metadata. |
| `POST /api/payments/create-order` | Firebase ID Token | `{ eventId, items: [{ tierId, quantity }] }` | Validates event status, prices, and remaining tier capacity in Firestore; creates a Razorpay order in INR paise. |
| `POST /api/payments/test-authorize` | Firebase ID Token | `{ razorpayOrderId, method, outcome }` | **Test mode only (`rzp_test_*`)**: returns a signed simulated payment payload or 402 failure for testing. |
| `POST /api/payments/verify` | Firebase ID Token | `{ bookingId, eventId, razorpayOrderId, razorpayPaymentId, razorpaySignature, items }` | Verifies Razorpay HMAC-SHA256 signature and mints signed QR ticket tokens. |
| `POST /api/payments/webhook` | `x-razorpay-signature` | Raw JSON body | Verifies Razorpay webhook HMAC-SHA256 (Hex) signature using `RAZORPAY_WEBHOOK_SECRET`. |
| `POST /api/payments/cashfree/create-order` | Firebase ID Token | `{ eventId, items, customerName?, customerPhone?, returnOrigin? }` | Validates event status, prices, and remaining capacity; creates a Cashfree PG v3 order and returns `paymentSessionId` and `mode`. |
| `POST /api/payments/cashfree/verify` | Firebase ID Token | `{ bookingId, eventId, cashfreeOrderId, items }` | Confirms `order_status === "PAID"` directly with Cashfree PG API, fetches payment reference, computes proof HMAC, and mints signed QR ticket tokens. |
| `POST /api/payments/cashfree/webhook` | `x-webhook-signature`, `x-webhook-timestamp` | Raw JSON body | Verifies Cashfree webhook HMAC-SHA256 (Base64) signature using `CASHFREE_CLIENT_SECRET`. |
| `POST /api/verify/validate-token` | Firebase ID Token | `{ qrCodeToken }` | Validates the HMAC-SHA256 signature of a scanned QR ticket token and returns its decoded payload (`tid`, `bid`, `eid`, `uid`, `tierId`, `iat`). |

---

## Local Development

### Prerequisites

- **Node.js** `22.x` (recommended; matches `render.yaml`)
- **npm** (or Bun)
- A **Firebase** project with Email/Password Authentication and Cloud Firestore enabled (`firebase-applet-config.json` populated in project root)
- Test/Sandbox credentials for **Cashfree**, **Razorpay**, or both

### Setup

1. **Install dependencies**
   ```bash
   npm install --legacy-peer-deps
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Fill in your `TICKET_SIGNING_SECRET` (32+ random bytes), payment keys, and public legal/support metadata (`VITE_LEGAL_BUSINESS_NAME`, `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`, `VITE_BUSINESS_ADDRESS`).

   > [!IMPORTANT]
   > Never commit `.env` or real API keys to source control. Use placeholders in `.env.example`.

3. **Start the development server**
   ```bash
   npm run dev
   ```
   This runs `tsx server.ts`, mounting Vite middleware in Express on `http://localhost:3000`.

### Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Express + Vite dev server on port `3000`. |
| `npm run build` | Builds the production client bundle into `dist/`. |
| `npm start` | Runs `node server.ts` serving API routes and static `dist/` assets (requires Node 22+ TypeScript execution support). |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`). |
| `npx eslint firestore.rules` | Validates Firestore security rules with `@firebase/eslint-plugin-security-rules`. |
| `npm run clean` | Removes `dist/` and `server.js`. |

---

## Render Deployment Guide

The repository includes a ready-to-use `render.yaml` Blueprint.

### Option A: Deploy with Render Blueprint

1. Push this repository to GitHub.
2. In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint** and select the repo.
3. Render automatically configures:
   - **Runtime**: Node `22`
   - **Build Command**: `npm install --legacy-peer-deps && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
   - **Auto-generated secret**: `TICKET_SIGNING_SECRET`
4. Fill in the `sync: false` environment variables in Render:
   - **Cashfree**: `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET` (and/or `CASHFREE_TEST_CLIENT_ID`, `CASHFREE_TEST_CLIENT_SECRET`), optionally set `CASHFREE_ENV` (`production`, `sandbox`, or `auto`)
   - **Razorpay**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (and/or `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`), optionally set `RAZORPAY_MODE` (`live`, `test`, or `auto`)
   - **Legal / KYC metadata**: `VITE_LEGAL_BUSINESS_NAME`, `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE`, `VITE_BUSINESS_ADDRESS`

### Post-Deployment Checklist

1. Verify server health: `curl https://<your-service>.onrender.com/api/health`
2. Verify active gateways: `curl https://<your-service>.onrender.com/api/payments/config`
3. Add your deployed domain to **Firebase Console → Authentication → Settings → Authorized domains**.
4. Whitelist your deployed domain in the **Cashfree** and/or **Razorpay** dashboards (for live payments and webhook URLs).
5. Note that `VITE_*` variables are baked in at build time—trigger a manual rebuild in Render if you change them.

---

## QR Verification Flow

1. After payment verification, `server.ts` generates a compact JSON payload `{ tid, bid, eid, uid, tierId, iat }`, base64url-encodes it, and appends an HMAC-SHA256 signature using `TICKET_SIGNING_SECRET` (`<payload>.<signature>`).
2. The attendee's **Digital Wallet** renders the signed token as a QR code (`qrcode`) with PNG download support.
3. At check-in, **Staff Scanner** reads the QR code (`html5-qrcode`), calls `POST /api/verify/validate-token` to verify the cryptographic signature, checks `/tickets/{ticketId}` in Firestore, and atomically marks `isUsed = true` while incrementing `checkedInCount` on the parent event.
4. Re-scanning an already used pass returns a **Duplicate** alert with the original check-in timestamp.

> [!IMPORTANT]
> Set a persistent `TICKET_SIGNING_SECRET` in production so previously issued QR passes remain valid across server restarts and redeployments.

---

## Contributing

1. Fork the repository and create a feature branch.
2. Keep `firebase-blueprint.json`, `firestore.rules`, and `src/types/evently.ts` synchronized for any data-model change.
3. Run `npm run lint`, `npm run build`, and `npx eslint firestore.rules` before opening a pull request.

---

## License

This project is licensed under the **MIT License**.

```text
MIT License

Copyright (c) 2026 Evently Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
