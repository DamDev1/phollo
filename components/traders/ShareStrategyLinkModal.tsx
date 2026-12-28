'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Share2,
  X,
} from 'lucide-react';

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

interface ShareStrategyLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  traderName: string;
  strategyTitle: string;
  handle: string;
  gainPercent?: number;
  monthlyPrice?: number;
}

export function ShareStrategyLinkModal({
  isOpen,
  onClose,
  traderName,
  strategyTitle,
  handle,
  gainPercent,
  monthlyPrice,
}: ShareStrategyLinkModalProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot
  );

  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const origin =
    mounted && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://phollo.app';

  const shareUrl = `${origin}/traders/${encodeURIComponent(handle)}`;
  const shareText = `Follow my verified MT5 strategy "${strategyTitle}" on Phollo — copy my trades automatically while your money stays with your own broker:`;

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const orig = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = orig;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !mounted) return;
    let active = true;
    QRCode.toDataURL(shareUrl, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#111614', light: '#FFFFFF' },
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
  }, [isOpen, mounted, shareUrl]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Copy ${traderName} on Phollo`,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch {
        // User dismissed or unsupported
      }
    }
    await handleCopyLink();
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `phollo-${handle}-qr.png`;
    a.click();
  };

  if (!mounted) return null;

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`;
  const telegramHref = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;
  const xHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-strategy-link-title"
          className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#111614]/55 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-[28px] border border-[#E7E1D3] bg-[#FAF7F0] text-[#111614] shadow-2xl"
          >
            {/* Forest-Green Header */}
            <div className="relative shrink-0 overflow-hidden bg-[#0B5B37] px-6 pb-5 pt-6 text-white">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 size-36 rounded-full bg-white/8"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close share link modal"
                className="absolute right-4 top-4 flex size-9 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 cursor-pointer"
              >
                <X className="size-4" />
              </button>

              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F7C948] px-3 py-1 text-[11px] font-extrabold text-[#111614]">
                <Link2 className="size-3.5" />
                <span>Verified Strategy Link</span>
              </span>

              <h3
                id="share-strategy-link-title"
                className="mt-3 font-display text-2xl font-extrabold tracking-tight text-white"
              >
                Share your strategy
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-white/80">
                Anyone who opens this link sees your verified results and can
                subscribe directly to{' '}
                <strong className="text-white">{traderName}</strong>.
              </p>

              {(typeof gainPercent === 'number' || typeof monthlyPrice === 'number') && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2 font-mono-nums text-[11px] font-bold text-white/90">
                  {typeof gainPercent === 'number' && (
                    <span className="rounded-full bg-[#08462A] px-3 py-1">
                      {gainPercent >= 0 ? '+' : ''}
                      {gainPercent.toFixed(1)}% return
                    </span>
                  )}
                  {typeof monthlyPrice === 'number' && (
                    <span className="rounded-full bg-[#08462A] px-3 py-1">
                      ${monthlyPrice.toFixed(0)}/mo
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Body */}
            <div className="space-y-4 overflow-y-auto p-6 text-xs">
              {/* Copyable Link Box */}
              <div className="rounded-2xl border border-[#E7E1D3] bg-white p-3.5">
                <span className="block text-[11px] font-bold text-[#6B726D]">
                  Your public strategy link
                </span>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    aria-label="Public strategy link"
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-[#EAE4D7] bg-[#FAF7F0] px-3 font-mono-nums text-xs font-semibold text-[#111614] outline-none"
                  />
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleCopyLink()}
                    className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-extrabold transition-colors cursor-pointer ${
                      copied
                        ? 'bg-[#0B5B37] text-white'
                        : 'bg-[#F7C948] text-[#111614] hover:bg-[#EFC03B]'
                    }`}
                  >
                    {copied ? (
                      <>
                        <Check className="size-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </motion.button>
                </div>
              </div>

              {/* Quick Share Channels */}
              <div className="grid grid-cols-3 gap-2">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                >
                  <span>WhatsApp</span>
                  <ExternalLink className="size-3" />
                </a>
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                >
                  <span>Telegram</span>
                  <ExternalLink className="size-3" />
                </a>
                <a
                  href={xHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                >
                  <span>Post on X</span>
                  <ExternalLink className="size-3" />
                </a>
              </div>

              {/* QR Code Card */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#E7E1D3] bg-white p-4">
                <div className="min-w-0 space-y-1.5">
                  <p className="font-display text-sm font-extrabold text-[#111614]">
                    Scannable QR code
                  </p>
                  <p className="text-[11.5px] leading-relaxed text-[#6B726D]">
                    Drop this on flyers, videos, or Instagram stories so copiers
                    can scan straight to your strategy.
                  </p>
                  <button
                    type="button"
                    disabled={!qrDataUrl}
                    onClick={handleDownloadQr}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-[#FAF7F0] px-3.5 text-[11px] font-extrabold text-[#0B5B37] transition-colors hover:bg-[#E8F4ED] disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="size-3.5" />
                    <span>Download QR</span>
                  </button>
                </div>

                <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#EAE4D7] bg-white p-1.5">
                  {qrDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt={`QR code for ${traderName}`}
                      width={84}
                      height={84}
                      className="size-full object-contain"
                    />
                  ) : (
                    <div className="size-full rounded-xl bg-[#FAF7F0]" />
                  )}
                </div>
              </div>

              {/* Native Share Button */}
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={() => void handleNativeShare()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0B5B37] px-6 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] cursor-pointer"
              >
                <Share2 className="size-4" />
                <span>Share link</span>
              </motion.button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
