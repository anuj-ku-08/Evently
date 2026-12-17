import { lazy, Suspense, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  useOrganizerBookings,
  useOrganizerEvents,
  useOrganizerLeads,
  usePublishedEvents,
  useUserBookings,
  useUserTickets,
} from './hooks/useEventlyData';
import { verifyCashfreeOrder } from './lib/api';
import {
  clearPendingCashfreeOrder,
  findExistingBookingByOrderId,
  readPendingCashfreeOrder,
  settleVerifiedBooking,
} from './lib/settlement';
import { AuthModal } from './components/AuthModal';
import { DiscoveryView } from './components/DiscoveryView';
import { EventDetailModal } from './components/EventDetailModal';
import { Navbar } from './components/Navbar';
import type { AppView } from './components/Navbar';
import type { LegalPageId } from './components/LegalPages';
import type { EventItem } from './types/evently';

const LEGAL_PAGE_IDS = new Set<LegalPageId>(['privacy', 'terms', 'refunds', 'contact']);

function getLegalPageFromUrl(): LegalPageId | null {
  const param = new URLSearchParams(window.location.search).get('page') as LegalPageId | null;
  return param && LEGAL_PAGE_IDS.has(param) ? param : null;
}

function getCashfreeReturnOrderId(): string | null {
  const raw = new URLSearchParams(window.location.search).get('cf_order_id');
  return raw && raw.trim() ? raw.trim() : null;
}

// Lazy-load secondary role views and heavy QR / Scanner modules for optimal initial bundle performance
const LegalPages = lazy(() =>
  import('./components/LegalPages').then((m) => ({ default: m.LegalPages }))
);
const TicketWallet = lazy(() =>
  import('./components/TicketWallet').then((m) => ({ default: m.TicketWallet }))
);
const OrganizerStudio = lazy(() =>
  import('./components/OrganizerStudio').then((m) => ({ default: m.OrganizerStudio }))
);
const StaffScanner = lazy(() =>
  import('./components/StaffScanner').then((m) => ({ default: m.StaffScanner }))
);
const AdminHub = lazy(() =>
  import('./components/AdminHub').then((m) => ({ default: m.AdminHub }))
);

function EventlyShell() {
  const { firebaseUser, profile, loading: authLoading, resendVerification, refreshVerification, logout } =
    useAuth();
  const [activeView, setActiveView] = useState<AppView>('discover');
  const [legalPage, setLegalPage] = useState<LegalPageId | null>(() => getLegalPageFromUrl());
  const [pendingCfOrderId, setPendingCfOrderId] = useState<string | null>(() => getCashfreeReturnOrderId());
  const [cfRecoveryNotice, setCfRecoveryNotice] = useState<{
    status: 'verifying' | 'success' | 'error';
    message: string;
  } | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => setLegalPage(getLegalPageFromUrl());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateApp(view: AppView) {
    if (legalPage) {
      window.history.pushState({}, '', window.location.pathname);
      setLegalPage(null);
    }
    setActiveView(view);
  }

  function openLegalPage(page: LegalPageId) {
    window.history.pushState({}, '', `${window.location.pathname}?page=${page}`);
    setLegalPage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const { data: publishedEvents, loading: eventsLoading } = usePublishedEvents();
  const { data: userTickets, loading: ticketsLoading } = useUserTickets(firebaseUser?.uid);
  const { data: userBookings } = useUserBookings(firebaseUser?.uid);

  const isOrganizerOrAdmin = profile?.role === 'ORGANIZER' || profile?.role === 'ADMIN';
  const { data: organizerEvents, loading: orgEventsLoading } = useOrganizerEvents(
    isOrganizerOrAdmin ? firebaseUser?.uid : undefined
  );
  const { data: organizerBookings } = useOrganizerBookings(
    isOrganizerOrAdmin ? firebaseUser?.uid : undefined
  );
  const {
    data: organizerLeads,
    loading: orgLeadsLoading,
    error: orgLeadsError,
  } = useOrganizerLeads(isOrganizerOrAdmin ? firebaseUser?.uid : undefined);

  // Route user to role-appropriate default workspace upon login
  useEffect(() => {
    if (!firebaseUser || !profile) {
      if (!authLoading && activeView !== 'discover') {
        setActiveView('discover');
      }
      return;
    }
    if (profile.role === 'STAFF' && activeView === 'discover') {
      setActiveView('scanner');
    } else if (profile.role === 'ADMIN' && activeView === 'discover') {
      setActiveView('admin');
    }
    // Only auto-route on initial role resolution
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser?.uid, profile?.role]);

  // Recover and settle Cashfree redirect return (?cf_order_id=...)
  useEffect(() => {
    if (!pendingCfOrderId || authLoading) return;

    if (!firebaseUser || !profile) {
      setCfRecoveryNotice({
        status: 'error',
        message: `Sign in to finalize and claim your Cashfree order (${pendingCfOrderId}).`,
      });
      setAuthModalOpen(true);
      return;
    }

    let active = true;
    const orderId = pendingCfOrderId;
    setCfRecoveryNotice({
      status: 'verifying',
      message: `Verifying Cashfree payment for order ${orderId}...`,
    });

    const cleanUrl = () => {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('cf_order_id');
      window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}`);
    };

    void (async () => {
      try {
        const existingId = await findExistingBookingByOrderId(firebaseUser.uid, orderId);
        if (existingId) {
          clearPendingCashfreeOrder(orderId);
          cleanUrl();
          if (!active) return;
          setPendingCfOrderId(null);
          setActiveView('wallet');
          setCfRecoveryNotice({
            status: 'success',
            message: `Cashfree payment confirmed (${orderId}). Your passes are ready in your wallet.`,
          });
          return;
        }

        const pending = readPendingCashfreeOrder(orderId);
        if (!pending || pending.userId !== firebaseUser.uid) {
          cleanUrl();
          if (!active) return;
          setPendingCfOrderId(null);
          setCfRecoveryNotice({
            status: 'error',
            message: `Returned from Cashfree (${orderId}), but checkout details were not found in this browser session. Check My Passes or contact support with your order ID.`,
          });
          return;
        }

        const verification = await verifyCashfreeOrder({
          bookingId: pending.bookingId,
          eventId: pending.event.id,
          cashfreeOrderId: orderId,
          items: pending.verifiedItems.map((vi) => ({
            tierId: vi.tierId,
            tierName: vi.tierName,
            quantity: vi.quantity,
          })),
        });

        await settleVerifiedBooking({
          bookingId: pending.bookingId,
          gateway: 'cashfree',
          orderId: verification.cashfreeOrderId,
          paymentId: verification.cashfreePaymentId,
          signature: verification.cashfreeSignature,
          totalAmount: pending.totalAmount,
          currency: pending.currency,
          verifiedItems: pending.verifiedItems,
          issuedTickets: verification.issuedTickets,
          event: pending.event,
          userId: firebaseUser.uid,
          profile,
        });

        clearPendingCashfreeOrder(orderId);
        cleanUrl();
        if (!active) return;
        setPendingCfOrderId(null);
        setActiveView('wallet');
        setCfRecoveryNotice({
          status: 'success',
          message: `Cashfree payment confirmed (${orderId}). Your QR passes have been issued.`,
        });
      } catch (err) {
        cleanUrl();
        if (!active) return;
        setPendingCfOrderId(null);
        setCfRecoveryNotice({
          status: 'error',
          message:
            err instanceof Error
              ? err.message
              : `Unable to verify Cashfree order ${orderId}.`,
        });
      }
    })();

    return () => {
      active = false;
    };
  }, [pendingCfOrderId, authLoading, firebaseUser, profile]);

  async function handleCheckVerified() {
    const verified = await refreshVerification();
    setVerificationNotice(
      verified
        ? 'Email verified. Full account permissions active.'
        : 'Verification still pending. Please check your inbox and click the verification link.'
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-black text-white">
      <Navbar
        activeView={activeView}
        onNavigate={navigateApp}
        isAuthenticated={Boolean(firebaseUser)}
        role={profile?.role}
        userName={profile?.name}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={() => {
          void logout();
          navigateApp('discover');
        }}
      />

      {/* Email Verification Prompt for Newly Registered Accounts */}
      {firebaseUser && !firebaseUser.emailVerified && (
        <div className="border-b border-white/25 bg-[#111111] px-6 py-3">
          <div className="mx-auto max-w-7xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
            <p className="text-white/85">
              {verificationNotice ||
                `Verification pending for ${firebaseUser.email}. Confirm your inbox link to unlock full administrative and verified access.`}
            </p>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => void resendVerification()}
                className="text-white underline underline-offset-4 cursor-pointer"
              >
                Resend Email
              </button>
              <button
                type="button"
                onClick={() => void handleCheckVerified()}
                className="border border-white/30 bg-black px-3 py-1.5 font-semibold text-white hover:border-white cursor-pointer"
              >
                Refresh Status
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cashfree Redirect Recovery Status Banner */}
      {cfRecoveryNotice && (
        <div
          className={`border-b px-6 py-3 ${
            cfRecoveryNotice.status === 'error'
              ? 'border-[#E5484D] bg-[#111111] text-[#E5484D]'
              : cfRecoveryNotice.status === 'success'
              ? 'border-[#16A34A] bg-[#111111] text-white'
              : 'border-white/25 bg-[#111111] text-white/85'
          }`}
          role={cfRecoveryNotice.status === 'error' ? 'alert' : 'status'}
        >
          <div className="mx-auto max-w-7xl flex items-center justify-between gap-4 text-xs">
            <p>{cfRecoveryNotice.message}</p>
            <button
              type="button"
              onClick={() => setCfRecoveryNotice(null)}
              className="shrink-0 text-white/60 hover:text-white uppercase tracking-wider cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {!legalPage && activeView === 'discover' && (
          <DiscoveryView
            events={publishedEvents}
            loading={eventsLoading}
            onSelectEvent={setSelectedEvent}
            onExploreClick={() => {
              document.getElementById('events-feed')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />
        )}

        <Suspense
          fallback={
            <div className="mx-auto max-w-7xl px-6 py-16">
              <div className="h-48 border border-[#374151] bg-[#111111] animate-pulse" />
            </div>
          }
        >
          {legalPage ? (
            <LegalPages
              page={legalPage}
              onSelectPage={openLegalPage}
              onBack={() => navigateApp('discover')}
            />
          ) : (
            <>
              {activeView === 'wallet' && firebaseUser && (
                <TicketWallet
                  tickets={userTickets}
                  bookings={userBookings}
                  loading={ticketsLoading}
                  onBrowseEvents={() => navigateApp('discover')}
                />
              )}

              {activeView === 'organizer' && isOrganizerOrAdmin && (
                <OrganizerStudio
                  events={organizerEvents}
                  bookings={organizerBookings}
                  leads={organizerLeads}
                  loading={orgEventsLoading}
                  leadsLoading={orgLeadsLoading}
                  leadsError={orgLeadsError}
                />
              )}

              {activeView === 'scanner' && (profile?.role === 'STAFF' || profile?.role === 'ADMIN') && (
                <StaffScanner />
              )}

              {activeView === 'admin' && profile?.role === 'ADMIN' && <AdminHub />}
            </>
          )}
        </Suspense>
      </main>

      <footer className="border-t border-white/15 bg-black py-10 px-6">
        <div className="mx-auto max-w-7xl flex flex-col md:flex-row items-center justify-between gap-6 text-xs text-white/55">
          <div className="flex items-center gap-4">
            <span className="font-display text-base font-bold text-white">Evently</span>
            <span className="text-white/40">·</span>
            <span>Cashfree &amp; Razorpay verified ticketing &amp; QR entry</span>
          </div>

          <nav className="flex flex-wrap items-center justify-center gap-6" aria-label="Legal and compliance">
            <button
              type="button"
              onClick={() => openLegalPage('privacy')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => openLegalPage('terms')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Terms &amp; Conditions
            </button>
            <button
              type="button"
              onClick={() => openLegalPage('refunds')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Refund Policy
            </button>
            <button
              type="button"
              onClick={() => openLegalPage('contact')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Contact Us
            </button>
          </nav>
        </div>
      </footer>

      <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />

      <EventDetailModal
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
        onRequireAuth={() => {
          setSelectedEvent(null);
          setAuthModalOpen(true);
        }}
        onGoToWallet={() => setActiveView('wallet')}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <EventlyShell />
    </AuthProvider>
  );
}
