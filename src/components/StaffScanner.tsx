import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { AlertTriangle, Camera, CheckCircle2, KeyRound, RefreshCw, Upload, XCircle } from 'lucide-react';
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

interface CameraOption {
  id: string;
  label: string;
}

function formatCameraErrorMessage(err: unknown): string {
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : 'Unable to access device camera.';
  const lower = raw.toLowerCase();

  if (lower.includes('notallowederror') || lower.includes('permission denied') || lower.includes('permission dismissed')) {
    return 'Camera permission was denied. Allow camera access in your browser site settings and try again, or use Upload QR Image.';
  }
  if (lower.includes('notfounderror') || lower.includes('requested device not found') || lower.includes('no camera')) {
    return 'No camera hardware was detected on this device. Use Upload QR Image or Paste Token instead.';
  }
  if (lower.includes('notreadableerror') || lower.includes('could not start video source') || lower.includes('in use')) {
    return 'Camera is currently in use by another app or browser tab. Close the other video session and retry.';
  }
  if (lower.includes('securityerror') || lower.includes('secure context') || lower.includes('https')) {
    return 'Live camera streaming requires a secure HTTPS connection.';
  }
  if (lower.includes('overconstrained')) {
    return 'Selected camera constraints are not supported by this device. Try selecting another camera or Upload QR Image.';
  }
  return raw;
}

export function StaffScanner() {
  const { firebaseUser } = useAuth();
  const [mode, setMode] = useState<ScanMode>('camera');
  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [manualToken, setManualToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);

  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void; isScanning?: boolean } | null>(null);
  const lockRef = useRef(false);
  const resetTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const sessionIdRef = useRef(0);

  const stopCamera = useCallback(async () => {
    sessionIdRef.current += 1;
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // Ignore stop errors if already idle
      }
      try {
        instance.clear();
      } catch {
        // Ignore clear errors if element already unmounted
      }
    }
    if (mountedRef.current) {
      setCameraActive(false);
      setStartingCamera(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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
      if (mountedRef.current) {
        setResult(null);
      }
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
        if (mountedRef.current) {
          setVerifying(false);
        }
      }
    },
    [firebaseUser, recordOutcome]
  );

  async function startCamera(overrideCameraId?: string) {
    await stopCamera();
    const mySessionId = sessionIdRef.current;
    setCameraError(null);
    setResult(null);
    lockRef.current = false;

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setCameraError('Live camera streaming requires HTTPS (or localhost). Use Upload QR Image or Paste Token.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser or embedded preview does not expose camera access. Use Upload QR Image or Paste Token.');
      return;
    }

    setStartingCamera(true);
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
      if (!mountedRef.current || mySessionId !== sessionIdRef.current) return;

      let available: CameraOption[] = [];
      try {
        const listed = await Html5Qrcode.getCameras();
        available = listed.map((cam, idx) => ({
          id: cam.id,
          label: cam.label || `Camera ${idx + 1}`,
        }));
        if (mountedRef.current && available.length > 0) {
          setCameras(available);
        }
      } catch {
        // Some browsers require starting a stream before enumerating cameras
      }

      if (!mountedRef.current || mySessionId !== sessionIdRef.current) return;

      const readerEl = document.getElementById('evently-qr-reader');
      if (!readerEl) {
        throw new Error('Camera viewfinder element is not mounted.');
      }

      const instance = new Html5Qrcode('evently-qr-reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });
      scannerRef.current = instance;

      const preferredFromList =
        overrideCameraId ||
        selectedCameraId ||
        available.find((c) => /back|rear|environment/i.test(c.label))?.id ||
        available[0]?.id;

      const scanConfig = {
        fps: 10,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          const size = Math.max(140, Math.min(280, Math.floor(minEdge * 0.72)));
          return { width: size, height: size };
        },
      };

      const targets: Array<string | MediaTrackConstraints> = [];
      if (preferredFromList) {
        targets.push(preferredFromList);
      }
      targets.push({ facingMode: 'environment' }, { facingMode: 'user' });

      let started = false;
      let lastError: unknown = null;

      for (const target of targets) {
        if (!mountedRef.current || mySessionId !== sessionIdRef.current) return;
        try {
          await instance.start(
            target,
            scanConfig,
            (decodedText) => {
              void verifyToken(decodedText);
            },
            () => {
              // Ignore frame decode misses
            }
          );
          started = true;
          break;
        } catch (attemptErr) {
          lastError = attemptErr;
          const msg = String(attemptErr).toLowerCase();
          if (msg.includes('notallowederror') || msg.includes('permission')) {
            break;
          }
        }
      }

      if (!started) {
        throw lastError || new Error('Unable to start any camera stream.');
      }

      if (!mountedRef.current || mySessionId !== sessionIdRef.current) {
        try {
          if (instance.isScanning) await instance.stop();
          instance.clear();
        } catch {
          // Ignore late cleanup errors
        }
        return;
      }

      try {
        const refreshed = await Html5Qrcode.getCameras();
        if (mountedRef.current && refreshed.length > 0) {
          const mapped = refreshed.map((cam, idx) => ({
            id: cam.id,
            label: cam.label || `Camera ${idx + 1}`,
          }));
          setCameras(mapped);
          if (preferredFromList && mapped.some((c) => c.id === preferredFromList)) {
            setSelectedCameraId(preferredFromList);
          } else if (!selectedCameraId) {
            setSelectedCameraId(mapped[0].id);
          }
        }
      } catch {
        // Ignore post-start camera enumeration failures
      }

      setCameraActive(true);
    } catch (err) {
      await stopCamera();
      if (mountedRef.current) {
        setCameraError(formatCameraErrorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setStartingCamera(false);
      }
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
            setCameraError(null);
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
              {cameras.length > 1 && (
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="evently-camera-select"
                    className="text-[11px] font-semibold uppercase tracking-wider text-white/60 shrink-0"
                  >
                    Camera Lens
                  </label>
                  <select
                    id="evently-camera-select"
                    value={selectedCameraId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedCameraId(nextId);
                      if (cameraActive) {
                        void startCamera(nextId);
                      }
                    }}
                    className="w-full border border-white/25 bg-black px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                  >
                    {cameras.map((cam) => (
                      <option key={cam.id} value={cam.id}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="relative min-h-[280px] w-full overflow-hidden border border-white/20 bg-black">
                <div
                  id="evently-qr-reader"
                  className="w-full [&_video]:w-full [&_video]:h-auto [&_video]:block"
                />
                {!cameraActive && !startingCamera && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-xs text-white/50 pointer-events-none">
                    <Camera className="h-8 w-8 text-white/30 mb-3" />
                    <p>Camera viewfinder idle. Start scanner to verify attendee passes.</p>
                  </div>
                )}
                {startingCamera && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 p-6 text-center text-xs uppercase tracking-wider text-white/75 pointer-events-none">
                    <RefreshCw className="h-5 w-5 animate-spin text-white/70" />
                    <span>Requesting camera stream...</span>
                  </div>
                )}
              </div>

              {cameraError && (
                <div role="alert" className="border border-[#E5484D] bg-[#E5484D]/10 p-4 space-y-2.5 text-xs text-[#FCA5A5]">
                  <p className="font-semibold text-white">Camera Unavailable</p>
                  <p>{cameraError}</p>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void stopCamera();
                        setMode('upload');
                      }}
                      className="border border-white/30 bg-black px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white hover:border-white cursor-pointer"
                    >
                      Use QR Image Upload
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void stopCamera();
                        setMode('paste');
                      }}
                      className="border border-white/30 bg-black px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white hover:border-white cursor-pointer"
                    >
                      Paste Token
                    </button>
                  </div>
                </div>
              )}

              <div className="flex gap-3">
                {!cameraActive ? (
                  <button
                    type="button"
                    disabled={startingCamera}
                    onClick={() => void startCamera()}
                    className="w-full border border-white bg-white py-3.5 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 disabled:opacity-50 cursor-pointer"
                  >
                    {startingCamera ? 'Starting Camera...' : 'Start Camera Viewfinder'}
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
