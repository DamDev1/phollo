'use client';

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { toBlob, toPng } from 'html-to-image';
import QRCode from 'qrcode';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import {
  ShareProfitPeriod,
  ShareResultCard,
} from '@/components/copier/ShareResultCard';

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export interface PeriodResultMetrics {
  profitUsd: number;
  profitPercent: number;
  curveValues: number[];
}

export interface ShareResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPeriod: ShareProfitPeriod;
  periodMetrics: Record<ShareProfitPeriod, PeriodResultMetrics>;
  leaderName: string | null;
  extraLeadersCount?: number;
  userId?: string;
}

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(
    navigator.userAgent || ''
  );
  return coarsePointer || mobileUa;
}

function triggerFileDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function ShareResultModal({
  isOpen,
  onClose,
  initialPeriod,
  periodMetrics,
  leaderName,
  extraLeadersCount = 0,
  userId,
}: ShareResultModalProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot
  );

  const [period, setPeriod] = useState<ShareProfitPeriod>(initialPeriod);
  const [showDollarAmount, setShowDollarAmount] = useState<boolean>(true);
  const [showLeader, setShowLeader] = useState<boolean>(true);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const captureRef = useRef<HTMLDivElement>(null);

  // Sync initial period & reset notices whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    queueMicrotask(() => {
      setPeriod(initialPeriod);
      setStatusNotice(null);
    });
  }, [isOpen, initialPeriod]);

  // Lock body scroll & support Escape key while open
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, saving, onClose]);

  // Generate real QR code data URL encoding the user's personal invite link
  useEffect(() => {
    if (!mounted) return;
    let active = true;

    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://phollo.app';
    const inviteCode = userId ? encodeURIComponent(userId) : 'join';
    const inviteUrl = `${origin}/signup?ref=${inviteCode}`;

    QRCode.toDataURL(inviteUrl, {
      width: 256,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#10201A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [mounted, userId]);

  const currentDate = useMemo(() => new Date(), []);
  const dateLabel = useMemo(() => formatDisplayDate(currentDate), [currentDate]);
  const activeMetrics = periodMetrics[period] || {
    profitUsd: 0,
    profitPercent: 0,
    curveValues: [0, 0],
  };

  const handleSavePicture = async () => {
    if (saving || !captureRef.current) return;
    setSaving(true);
    setStatusNotice(null);

    try {
      // Wait for Bricolage Grotesque & Plus Jakarta Sans to finish loading
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }

      // Let React paint any latest toggle changes cleanly
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );

      const node = captureRef.current;
      const exportOptions = {
        pixelRatio: 3,
        width: 400,
        height: 500,
        backgroundColor: '#0B5D3B',
        cacheBust: true,
      };

      let blob: Blob | null = null;
      try {
        blob = await toBlob(node, exportOptions);
      } catch {
        blob = null;
      }

      if (!blob) {
        const dataUrl = await toPng(node, exportOptions);
        const res = await fetch(dataUrl);
        blob = await res.blob();
      }

      if (!blob) {
        throw new Error('Could not generate image file.');
      }

      const fileName = `phollo-result-${formatLocalIsoDate(new Date())}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });

      // On mobile, prefer the native Web Share API with the PNG file
      const canNativeFileShare =
        isLikelyMobileDevice() &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] });

      if (canNativeFileShare) {
        try {
          await navigator.share({
            files: [file],
            title: 'My Phollo Result',
            text: 'Copy real traders, automatically.',
          });
          setStatusNotice({ type: 'success', text: 'Picture saved' });
          return;
        } catch (shareErr: unknown) {
          // If the user simply dismissed the share sheet, don't show an error
          if (
            shareErr instanceof Error &&
            shareErr.name === 'AbortError'
          ) {
            return;
          }
          // Otherwise fall back cleanly to downloading the PNG
        }
      }

      triggerFileDownload(blob, fileName);
      setStatusNotice({ type: 'success', text: 'Picture saved' });
    } catch (err: unknown) {
      setStatusNotice({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? `Could not save picture: ${err.message}`
            : 'Could not save picture. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!mounted) return null;

  const periodOptions: Array<{ value: ShareProfitPeriod; label: string }> = [
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' },
  ];

  const cardProps = {
    period,
    dateLabel,
    profitPercent: activeMetrics.profitPercent,
    profitUsd: activeMetrics.profitUsd,
    curveValues: activeMetrics.curveValues,
    showDollarAmount,
    showLeader,
    leaderName,
    extraLeadersCount,
    qrDataUrl,
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-result-title"
          className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => !saving && onClose()}
            className="fixed inset-0 bg-[#10201A]/60 backdrop-blur-xs"
          />

          {/* Offscreen Fixed 400x500 Capture Target (Always 4:5 -> 1200x1500 @ 3x) */}
          <div
            aria-hidden="true"
            className="pointer-events-none fixed -left-[9999px] top-0 h-[500px] w-[400px] overflow-hidden"
          >
            <div ref={captureRef} className="h-[500px] w-[400px]">
              <ShareResultCard {...cardProps} className="h-[500px] w-[400px]" />
            </div>
          </div>

          {/* Modal / Bottom Sheet Container */}
          <motion.div
            initial={{ opacity: 0, y: 28, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-[#FBF7EE] text-[#10201A] shadow-2xl md:max-w-[780px] md:flex-row md:rounded-[30px]"
          >
            {/* Mobile Drag Handle */}
            <div className="flex justify-center pt-3 pb-1 md:hidden">
              <span
                aria-hidden="true"
                className="h-1 w-10 rounded-full bg-[#CFC6B4]"
              />
            </div>

            {/* Mobile Top Header */}
            <div className="flex items-center justify-between px-5 pb-3 pt-1 md:hidden">
              <h2
                id="share-result-title-mobile"
                className="font-display text-xl font-extrabold tracking-tight text-[#10201A]"
              >
                Share your result
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="Close share sheet"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#EFE9DA] text-[#10201A] transition-colors hover:bg-[#E4DCC8] disabled:opacity-50 cursor-pointer"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            {/* Desktop Left Column / Mobile Preview Area */}
            <div className="flex flex-1 flex-col overflow-y-auto px-5 pb-5 md:w-[46%] md:flex-none md:items-center md:justify-center md:overflow-visible md:bg-[#EFE9DA] md:p-7">
              <div className="mx-auto w-full max-w-[290px] sm:max-w-[310px] md:max-w-[300px]">
                <ShareResultCard {...cardProps} className="shadow-lg" />
              </div>

              {/* Mobile Controls (inside scroll area so small screens never clip) */}
              <div className="mt-5 space-y-4 md:hidden">
                {/* Time Switch */}
                <div
                  role="group"
                  aria-label="Select result timeframe"
                  className="grid grid-cols-3 rounded-full bg-[#EFE9DA] p-1"
                >
                  {periodOptions.map((opt) => {
                    const active = period === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        aria-label={`Show ${opt.label.toLowerCase()} profit`}
                        onClick={() => setPeriod(opt.value)}
                        className={`min-h-[44px] rounded-full px-3 text-sm font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0B5D3B] text-white shadow-xs'
                            : 'text-[#10201A]/70 hover:text-[#10201A]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {/* Toggle Switches */}
                <div className="divide-y divide-[#E7E0D0] border-y border-[#E7E0D0]">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm font-bold text-[#10201A]">
                      Show dollar amount
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showDollarAmount}
                      aria-label="Show dollar amount on result picture"
                      onClick={() => setShowDollarAmount((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-end px-1 cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                          showDollarAmount ? 'bg-[#0B5D3B]' : 'bg-[#CFC6B4]'
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                            showDollarAmount ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm font-bold text-[#10201A]">
                      Show who I am copying
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showLeader}
                      aria-label="Show who I am copying on result picture"
                      onClick={() => setShowLeader((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-end px-1 cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                          showLeader ? 'bg-[#0B5D3B]' : 'bg-[#CFC6B4]'
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                            showLeader ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Desktop Right Controls Pane */}
            <div className="hidden flex-1 flex-col justify-between bg-[#FBF7EE] p-7 md:flex">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2
                      id="share-result-title"
                      className="font-display text-2xl font-extrabold tracking-tight text-[#10201A]"
                    >
                      Share your result
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#5F6862]">
                      Save a picture. Post it on WhatsApp, Instagram or X.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={onClose}
                    aria-label="Close share dialog"
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-[#EFE9DA] text-[#10201A] transition-colors hover:bg-[#E4DCC8] disabled:opacity-50 cursor-pointer"
                  >
                    <X className="size-5" aria-hidden="true" />
                  </button>
                </div>

                {/* Time Switch */}
                <div className="mt-6">
                  <p className="mb-2 text-xs font-bold text-[#5F6862]">Time</p>
                  <div
                    role="group"
                    aria-label="Select result timeframe"
                    className="grid grid-cols-3 rounded-full bg-[#EFE9DA] p-1"
                  >
                    {periodOptions.map((opt) => {
                      const active = period === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          aria-label={`Show ${opt.label.toLowerCase()} profit`}
                          onClick={() => setPeriod(opt.value)}
                          className={`min-h-[44px] rounded-full px-3 text-xs font-extrabold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#0B5D3B] text-white shadow-xs'
                              : 'text-[#10201A]/75 hover:text-[#10201A]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Switches */}
                <div className="mt-5 divide-y divide-[#E7E0D0] border-y border-[#E7E0D0]">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm font-bold text-[#10201A]">
                      Show dollar amount
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showDollarAmount}
                      aria-label="Show dollar amount on result picture"
                      onClick={() => setShowDollarAmount((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-end px-1 cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                          showDollarAmount ? 'bg-[#0B5D3B]' : 'bg-[#CFC6B4]'
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                            showDollarAmount ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm font-bold text-[#10201A]">
                      Show who I am copying
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showLeader}
                      aria-label="Show who I am copying on result picture"
                      onClick={() => setShowLeader((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-end px-1 cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                          showLeader ? 'bg-[#0B5D3B]' : 'bg-[#CFC6B4]'
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                            showLeader ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </div>

                <p className="mt-4 text-xs leading-relaxed text-[#6B726D]">
                  Your balance is never on the picture. Turn off the dollar
                  amount and only the percent shows.
                </p>
              </div>

              {/* Desktop Bottom CTA + Feedback */}
              <div className="mt-6 space-y-2.5">
                {statusNotice && (
                  <div
                    role={statusNotice.type === 'error' ? 'alert' : 'status'}
                    className={`flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-bold ${
                      statusNotice.type === 'success'
                        ? 'bg-[#E5F4EC] text-[#0B5D3B]'
                        : 'bg-[#FDF1F1] text-[#C93B2B]'
                    }`}
                  >
                    {statusNotice.type === 'success' ? (
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{statusNotice.text}</span>
                  </div>
                )}

                <motion.button
                  type="button"
                  whileTap={!saving ? { scale: 0.985 } : undefined}
                  disabled={saving}
                  onClick={() => void handleSavePicture()}
                  aria-label="Save result picture as PNG"
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#0B5D3B] px-6 text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-[#08482D] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>Saving picture...</span>
                    </>
                  ) : (
                    <>
                      <Download className="size-4" aria-hidden="true" />
                      <span>Save picture</span>
                    </>
                  )}
                </motion.button>
              </div>
            </div>

            {/* Mobile Sticky Footer CTA + Feedback */}
            <div className="shrink-0 space-y-2.5 border-t border-[#EAE3D2] bg-[#FBF7EE] px-5 pb-[calc(16px+env(safe-area-inset-bottom))] pt-3.5 md:hidden">
              {statusNotice && (
                <div
                  role={statusNotice.type === 'error' ? 'alert' : 'status'}
                  className={`flex items-center justify-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-bold ${
                    statusNotice.type === 'success'
                      ? 'bg-[#E5F4EC] text-[#0B5D3B]'
                      : 'bg-[#FDF1F1] text-[#C93B2B]'
                  }`}
                >
                  {statusNotice.type === 'success' ? (
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{statusNotice.text}</span>
                </div>
              )}

              <motion.button
                type="button"
                whileTap={!saving ? { scale: 0.985 } : undefined}
                disabled={saving}
                onClick={() => void handleSavePicture()}
                aria-label="Save result picture as PNG"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#0B5D3B] px-6 text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-[#08482D] disabled:opacity-60 cursor-pointer"
              >
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Saving picture...</span>
                  </>
                ) : (
                  <>
                    <Download className="size-4" aria-hidden="true" />
                    <span>Save picture</span>
                  </>
                )}
              </motion.button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
