import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { AlertTriangle, Camera, CheckCircle2, KeyRound, Upload, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { validateQrToken } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatTimestamp } from '../lib/format';
import type { TicketRecord, VerificationResult } from '../types/evently';

type ScanMode = 'camera' | 'upload' | 'paste';

interface ScanHistoryEntry extends VerificationResult {
  id: string;
  scannedAt: string;
}

export function StaffScanner() {
  const { firebaseUser } = useAuth();
  const [mode, setMode] = useState<ScanMode>('camera');
  const [cameraActive, setCameraActive] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);

  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  const lockRef = useRef(false);
  const resetTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch {
        // Ignore stop errors if already idle
      }
      scannerRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopCamera();
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, [stopCamera]);

  const recordOutcome = useCallback((outcome: VerificationResult) => {
    setResult(outcome);
    setHistory((prev) => [
      { ...outcome, id: `${Date.now()}_${Math.random()}`, scannedAt: new Date().toLocaleTimeString() },
      ...prev.slice(0, 14),
    ]);

    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => {
      setResult(null);
      lockRef.current = false;
    }, 2000);
  }, []);

  const verifyToken = useCallback(
    async (rawToken: string) => {
      if (!firebaseUser || lockRef.current) return;
      const trimmed = rawToken.trim();
      if (!trimmed) return;

      lockRef.current = true;
      setVerifying(true);

      try {
        const sigCheck = await validateQrToken(trimmed);
        if (!sigCheck.valid || !sigCheck.payload) {
          recordOutcome({
            status: 'INVALID',
            message: sigCheck.message || 'Unrecognized or tampered QR signature.',
          });
          return;
        }

        const { tid, eid } = sigCheck.payload;
        const checkedInAtIso = new Date().toISOString();

        const txResult = await runTransaction(db, async (tx) => {
          const ticketRef = doc(db, 'tickets', tid);
          const ticketSnap = await tx.get(ticketRef);

          if (!ticketSnap.exists()) {
            return { status: 'INVALID' as const, message: 'Ticket record not found in database.' };
          }

          const ticket = ticketSnap.data() as TicketRecord;
          if (ticket.qrCodeToken !== trimmed) {
            return { status: 'INVALID' as const, message: 'QR token mismatch against issued pass.' };
          }

          if (ticket.isUsed) {
            return {
              status: 'DUPLICATE' as const,
              message: `Ticket already checked in (${formatTimestamp(ticket.checkedInAt)}).`,
              attendeeName: ticket.attendeeName,
              tierName: ticket.tierName,
              eventTitle: ticket.eventTitle,
              checkedInAt: ticket.checkedInAt,
            };
          }

          const eventRef = doc(db, 'events', eid);
          const eventSnap = await tx.get(eventRef);
          const currentCount = eventSnap.exists() ? Number(eventSnap.data().checkedInCount || 0) : 0;

          tx.update(ticketRef, {
            isUsed: true,
            checkedInAt: checkedInAtIso,
            checkedInBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });

          if (eventSnap.exists()) {
            tx.update(eventRef, {
              checkedInCount: currentCount + 1,
              updatedAt: serverTimestamp(),
            });
          }

          return {
            status: 'SUCCESS' as const,
            message: 'Ticket verified and checked in.',
            attendeeName: ticket.attendeeName,
            tierName: ticket.tierName,
            eventTitle: ticket.eventTitle,
            checkedInAt: checkedInAtIso,
          };
        });

        recordOutcome(txResult);
      } catch (err) {
        if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(err, OperationType.UPDATE, 'tickets');
        }
        recordOutcome({
          status: 'INVALID',
          message: err instanceof Error ? err.message : 'Verification failed.',
        });
      } finally {
        setVerifying(false);
      }
    },
    [firebaseUser, recordOutcome]
  );

  async function startCamera() {
    await stopCamera();
    setResult(null);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const instance = new Html5Qrcode('evently-qr-reader');
      scannerRef.current = instance;
      await instance.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => {
          void verifyToken(decodedText);
        },
        () => {
          // Ignore frame decode misses
        }
      );
      setCameraActive(true);
    } catch (err) {
      setCameraActive(false);
      recordOutcome({
        status: 'INVALID',
        message: err instanceof Error ? `Camera error: ${err.message}` : 'Unable to access device camera.',
      });
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifying(true);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const decoder = new Html5Qrcode('evently-qr-file-decoder');
      const decoded = await decoder.scanFile(file, false);
      decoder.clear();
      await verifyToken(decoded);
    } catch {
      recordOutcome({
        status: 'INVALID',
        message: 'Could not detect a valid QR code in the uploaded image.',
      });
      setVerifying(false);
    } finally {
      e.target.value = '';
    }
  }

  function handlePasteSubmit(e: FormEvent) {
    e.preventDefault();
    void verifyToken(manualToken);
  }

  const verifiedCount = history.filter((h) => h.status === 'SUCCESS').length;
  const blockedCount = history.filter((h) => h.status !== 'SUCCESS').length;

  return (
    <section className="mx-auto max-w-5xl px-6 py-14 space-y-8">
      <div className="border-b border-white/15 pb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">Gate Verification</p>
          <h1 className="font-display mt-2 text-4xl font-bold text-white">Staff QR Scanner</h1>
        </div>
        <div className="flex items-center gap-6 font-mono text-xs tabular-nums">
          <span className="text-[#16A34A]">Cleared: {verifiedCount}</span>
          <span className="text-white/70">Blocked: {blockedCount}</span>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-3 border border-white/25 bg-black">
        <button
          type="button"
          onClick={() => {
            setMode('camera');
          }}
          className={`flex items-center justify-center gap-2 py-3.5 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
            mode === 'camera' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
          }`}
        >
          <Camera className="h-4 w-4" />
          Live Camera
        </button>
        <button
          type="button"
          onClick={() => {
            void stopCamera();
            setMode('upload');
          }}
          className={`flex items-center justify-center gap-2 py-3.5 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
            mode === 'upload' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
          }`}
        >
          <Upload className="h-4 w-4" />
          Upload QR Image
        </button>
        <button
          type="button"
          onClick={() => {
            void stopCamera();
            setMode('paste');
          }}
          className={`flex items-center justify-center gap-2 py-3.5 text-xs font-semibold uppercase tracking-wider cursor-pointer ${
            mode === 'paste' ? 'bg-white text-black' : 'text-white/70 hover:text-white'
          }`}
        >
          <KeyRound className="h-4 w-4" />
          Paste Token
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Input Surface */}
        <div className="lg:col-span-7 border border-[#374151] bg-[#111111] p-6 space-y-5">
          {mode === 'camera' && (
            <div className="space-y-4">
              <div
                id="evently-qr-reader"
                className="min-h-[280px] w-full border border-white/20 bg-black flex items-center justify-center text-xs text-white/45"
              >
                {!cameraActive && 'Camera viewfinder idle. Start scanner to verify attendee passes.'}
              </div>
              <div className="flex gap-3">
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="w-full border border-white bg-white py-3.5 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 cursor-pointer"
                  >
                    Start Camera Viewfinder
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void stopCamera()}
                    className="w-full border border-white/40 bg-black py-3.5 text-xs font-semibold uppercase tracking-wider text-white hover:bg-black/80 cursor-pointer"
                  >
                    Stop Camera
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === 'upload' && (
            <div className="space-y-4">
              <div id="evently-qr-file-decoder" className="hidden" />
              <label className="flex flex-col items-center justify-center border border-dashed border-white/30 bg-black p-12 text-center cursor-pointer hover:border-white">
                <Upload className="h-8 w-8 text-white/60 mb-3" />
                <span className="text-sm font-semibold text-white">Select QR Pass Image (PNG / JPG)</span>
                <span className="mt-1 text-xs text-white/50">
                  Ideal fallback for desktop workstations without cameras
                </span>
                <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>
          )}

          {mode === 'paste' && (
            <form onSubmit={handlePasteSubmit} className="space-y-4">
              <label className="block text-xs font-semibold uppercase tracking-wider text-white/70">
                Signed QR Payload Token
              </label>
              <textarea
                rows={4}
                required
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste cryptographically signed ticket token..."
                className="w-full border border-white/25 bg-black p-4 font-mono text-xs text-white focus:border-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={verifying}
                className="w-full border border-white bg-white py-3.5 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 disabled:opacity-50 cursor-pointer"
              >
                {verifying ? 'Validating Signature...' : 'Verify & Check In'}
              </button>
            </form>
          )}
        </div>

        {/* Right: Instant Validation Status Feedback */}
        <div className="lg:col-span-5 space-y-5">
          {result ? (
            <div
              role="status"
              className={`border p-6 space-y-3 ${
                result.status === 'SUCCESS'
                  ? 'border-[#16A34A] bg-[#16A34A]/10'
                  : result.status === 'DUPLICATE'
                  ? 'border-[#D97706] bg-[#D97706]/10'
                  : 'border-[#E5484D] bg-[#E5484D]/10'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {result.status === 'SUCCESS' && <CheckCircle2 className="h-6 w-6 text-[#16A34A]" />}
                {result.status === 'DUPLICATE' && <AlertTriangle className="h-6 w-6 text-[#D97706]" />}
                {result.status === 'INVALID' && <XCircle className="h-6 w-6 text-[#E5484D]" />}
                <span className="text-sm font-bold tracking-wider uppercase text-white">
                  {result.status === 'SUCCESS'
                    ? 'Entry Cleared'
                    : result.status === 'DUPLICATE'
                    ? 'Duplicate Scan — Denied'
                    : 'Invalid Pass — Denied'}
                </span>
              </div>
              <p className="text-xs text-white/85">{result.message}</p>
              {result.attendeeName && (
                <div className="border-t border-white/15 pt-3 text-xs space-y-1">
                  <p className="text-white font-semibold">{result.attendeeName}</p>
                  <p className="text-white/70">
                    {result.tierName} · {result.eventTitle}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="border border-[#374151] bg-black p-6 text-xs text-white/55">
              Ready for next pass verification. Valid check-ins automatically lock single-use state and reset in 2 seconds.
            </div>
          )}

          {history.length > 0 && (
            <div className="border border-[#374151] bg-black">
              <div className="border-b border-white/15 bg-[#111111] px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                Recent Gate Scans
              </div>
              <div className="divide-y divide-white/10 max-h-64 overflow-y-auto">
                {history.map((entry) => (
                  <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">
                        {entry.attendeeName || 'Unknown Token'}
                      </p>
                      <p className="font-mono text-[11px] text-white/50">{entry.scannedAt}</p>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold shrink-0 ${
                        entry.status === 'SUCCESS'
                          ? 'text-[#16A34A]'
                          : entry.status === 'DUPLICATE'
                          ? 'text-[#D97706]'
                          : 'text-[#E5484D]'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
