'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import LandingBrand from '@/components/landing/LandingBrand';

type WaitlistRole = 'COPIER' | 'TRADER';

interface ConfirmedEntry {
  name: string;
  email: string;
  role: WaitlistRole;
  status: string;
  position: number;
  referralCode: string;
  referralsCount: number;
  referralUrl: string;
}

const easeCurve = [0.22, 1, 0.36, 1] as const;

export default function WaitlistView() {
  const searchParams = useSearchParams();
  const initialRole: WaitlistRole =
    searchParams.get('role')?.toUpperCase() === 'TRADER' ? 'TRADER' : 'COPIER';
  const refParam = searchParams.get('ref')?.trim() || '';

  const [role, setRole] = useState<WaitlistRole>(initialRole);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [contactHandle, setContactHandle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState<ConfirmedEntry | null>(null);
  const [alreadyJoined, setAlreadyJoined] = useState(false);
  const [copied, setCopied] = useState(false);
  const [totalWaiting, setTotalWaiting] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/waitlist', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.totalCount === 'number') {
          setTotalWaiting(data.totalCount);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (name.trim().length < 2) {
      setError('Please enter your name.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          role,
          contactHandle: contactHandle.trim() || undefined,
          ref: refParam || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.entry) {
        setError(data.error || 'Could not join the waitlist. Please try again.');
        return;
      }

      setConfirmed(data.entry as ConfirmedEntry);
      setAlreadyJoined(Boolean(data.alreadyJoined));
      if (!data.alreadyJoined) {
        setTotalWaiting((prev) => (prev !== null ? prev + 1 : data.entry.position));
      }
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyLink = async () => {
    if (!confirmed?.referralUrl) return;
    try {
      await navigator.clipboard.writeText(confirmed.referralUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore
    }
  };

  const shareText = confirmed
    ? `I just reserved spot #${confirmed.position} on Phollo — automatic MT5 copy trading where your money stays in your own broker account. Join the waitlist:`
    : '';
  const whatsappUrl = confirmed
    ? `https://wa.me/?text=${encodeURIComponent(`${shareText} ${confirmed.referralUrl}`)}`
    : '#';
  const telegramUrl = confirmed
    ? `https://t.me/share/url?url=${encodeURIComponent(confirmed.referralUrl)}&text=${encodeURIComponent(shareText)}`
    : '#';
  const xUrl = confirmed
    ? `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(confirmed.referralUrl)}`
    : '#';

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col justify-between bg-[#FAF7F0] text-[#111614] antialiased selection:bg-[#FACC15]/40 selection:text-[#111614]">
        {/* Top Bar */}
        <header className="border-b border-[#E7E2D5] bg-[#FAF7F0]/95 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <LandingBrand />

            <div className="flex items-center gap-3">
              {/* <Link
                href="/login"
                className="text-xs font-bold text-[#4F5852] transition-colors hover:text-[#0B5B37]"
              >
                Tester log in
              </Link> */}
              <Link
                href="/"
                className="inline-flex h-9 items-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
              >
                Explore Phollo
              </Link>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 sm:py-16 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Pitch Column */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: easeCurve }}
              className="space-y-6 lg:col-span-6"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FDE68A] px-3.5 py-1 text-[11px] font-extrabold text-[#111614]">
                  <span>Early Access Waitlist</span>
                </span>
                {totalWaiting !== null && totalWaiting > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D8E9DF] bg-[#E8F4ED] px-3 py-1 text-[11px] font-bold text-[#0B5B37]">
                    <Users className="size-3.5" />
                    <span className="font-mono-nums">
                    {(totalWaiting + 100).toLocaleString()} joined
                    </span>
                  </span>
                )}
              </div>

              <h1 className="font-display text-4xl font-extrabold tracking-tight text-[#111614] sm:text-5xl lg:leading-[1.06]">
                Copy real traders.{' '}
                <span className="relative inline-block">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-1 h-3 rounded-sm bg-[#FACC15]/85"
                  />
                  <span className="relative">Automatically.</span>
                </span>
              </h1>

              <p className="max-w-lg text-sm leading-relaxed text-[#4F5852] sm:text-base">
                We onboard traders in controlled waves so every Sync Agent runs
                fast and reliably 24/7. Reserve your spot as a{' '}
                <strong className="text-[#111614]">Copy Trader</strong> or{' '}
                <strong className="text-[#111614]">Real Trader (Leader)</strong>{' '}
                and get notified the moment your wave opens.
              </p>

              {/* 3 Trust Cards */}
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3 lg:grid-cols-1">
                <div className="flex items-start gap-3 rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#E8F4ED] text-[#0B5B37]">
                    <ShieldCheck className="size-4.5" />
                  </span>
                  <div className="text-xs">
                    <p className="font-extrabold text-[#111614]">
                      Your money stays with your broker
                    </p>
                    <p className="mt-0.5 text-[#5F6862]">
                      Phollo never holds trading funds. Leaders connect with
                      view-only investor access.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#92610B]">
                    <Bot className="size-4.5" />
                  </span>
                  <div className="text-xs">
                    <p className="font-extrabold text-[#111614]">
                      Your own lot size &amp; equity stop limits
                    </p>
                    <p className="mt-0.5 text-[#5F6862]">
                      Sync Agents copy trades automatically 24/7 with full risk
                      control and pause anytime.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#E8F4ED] text-[#0B5B37]">
                    <TrendingUp className="size-4.5" />
                  </span>
                  <div className="text-xs">
                    <p className="font-extrabold text-[#111614]">
                      Leaders keep 90% of subscriber fees
                    </p>
                    <p className="mt-0.5 text-[#5F6862]">
                      Set your own monthly fee, share your verified track
                      record, and withdraw earnings.
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Right Signup / Confirmed Card */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.08, ease: easeCurve }}
              className="lg:col-span-6"
            >
              <div className="overflow-hidden rounded-[28px] border border-[#E7E1D3] bg-white shadow-[0_20px_55px_-28px_rgba(17,22,20,0.16)]">
                {/* Forest Green Header */}
                <div className="relative overflow-hidden bg-[#0B5B37] px-6 py-6 text-white sm:px-8">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 -top-10 size-36 rounded-full bg-white/8"
                  />
                  <span className="relative inline-flex items-center gap-1.5 rounded-full bg-[#F7C948] px-3 py-1 text-[11px] font-extrabold text-[#111614]">
                    {confirmed ? 'Spot Reserved' : 'Priority Access'}
                  </span>
                  <h2 className="relative mt-3 font-display text-2xl font-extrabold tracking-tight text-white">
                    {confirmed
                      ? alreadyJoined
                        ? `Welcome back, ${confirmed.name}!`
                        : `You're #${confirmed.position} on the list!`
                      : 'Reserve your Phollo spot'}
                  </h2>
                  <p className="relative mt-1 text-xs leading-relaxed text-white/80">
                    {confirmed
                      ? `We saved your spot as a ${confirmed.role === 'TRADER' ? 'Real Trader (Leader)' : 'Copy Trader'} and emailed ${confirmed.email}.`
                      : 'Pick your role below. Real Traders with verified live accounts get fast-tracked.'}
                  </p>
                </div>

                {/* Card Body */}
                <div className="p-6 sm:p-8">
                  {confirmed ? (
                    <div className="space-y-5">
                      {/* Position Badge */}
                      <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#D8E9DF] bg-[#F1F8F4] p-4">
                        <div>
                          <span className="block text-[11px] font-bold uppercase tracking-wider text-[#5F6862]">
                            Queue position
                          </span>
                          <span className="font-display font-mono-nums text-3xl font-extrabold text-[#0B5B37]">
                            #{confirmed.position}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[11px] font-bold uppercase tracking-wider text-[#5F6862]">
                            Friends referred
                          </span>
                          <span className="font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                            {confirmed.referralsCount}
                          </span>
                        </div>
                      </div>

                      {/* Referral Share Box */}
                      <div className="space-y-2.5 rounded-2xl border border-[#E7E1D3] bg-[#FAF7F0] p-4">
                        <p className="text-xs font-extrabold text-[#111614]">
                          Move up the line — share your invite link
                        </p>
                        <div className="flex items-center gap-2 rounded-xl border border-[#DDD7C8] bg-white px-3 py-2">
                          <span className="min-w-0 flex-1 truncate font-mono-nums text-xs font-semibold text-[#111614]">
                            {confirmed.referralUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyLink()}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#0B5B37] px-3 text-[11px] font-extrabold text-white transition-colors hover:bg-[#09472B] cursor-pointer"
                          >
                            {copied ? (
                              <>
                                <Check className="size-3" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-1">
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                          >
                            <span>WhatsApp</span>
                            <ExternalLink className="size-3" />
                          </a>
                          <a
                            href={telegramUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                          >
                            <span>Telegram</span>
                            <ExternalLink className="size-3" />
                          </a>
                          <a
                            href={xUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3 text-xs font-extrabold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                          >
                            <span>X / Twitter</span>
                            <ExternalLink className="size-3" />
                          </a>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs text-[#5F6862]">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B5B37]">
                          <CheckCircle2 className="size-4" />
                          <span>Confirmation sent to your inbox</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmed(null);
                            setName('');
                            setEmail('');
                            setContactHandle('');
                          }}
                          className="font-bold text-[#111614] underline underline-offset-2 cursor-pointer"
                        >
                          Add another
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleSubmit} className="space-y-4">
                      {/* Role Selector */}
                      <div>
                        <span className="mb-2 block text-xs font-bold text-[#111614]">
                          How do you want to use Phollo?
                        </span>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setRole('COPIER')}
                            className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                              role === 'COPIER'
                                ? 'border-[#0B5B37] bg-[#E8F4ED] ring-1 ring-[#0B5B37]'
                                : 'border-[#E7E1D3] bg-[#FAF7F0] hover:border-[#0B5B37]/40'
                            }`}
                          >
                            <p className="text-xs font-extrabold text-[#111614]">
                              Copy Trader
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#5F6862]">
                              Copy verified leaders automatically
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() => setRole('TRADER')}
                            className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                              role === 'TRADER'
                                ? 'border-[#0B5B37] bg-[#E8F4ED] ring-1 ring-[#0B5B37]'
                                : 'border-[#E7E1D3] bg-[#FAF7F0] hover:border-[#0B5B37]/40'
                            }`}
                          >
                            <p className="text-xs font-extrabold text-[#111614]">
                              Real Trader (Leader)
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#5F6862]">
                              Share trades &amp; keep 90% of fees
                            </p>
                          </button>
                        </div>
                      </div>

                      <AnimatePresence initial={false}>
                        {error && (
                          <motion.div
                            role="alert"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            className="flex items-start gap-2 rounded-2xl border border-[#F5C6C2] bg-[#FDF1F1] px-3.5 py-2.5 text-xs font-semibold text-[#C93B2B]"
                          >
                            <AlertCircle className="mt-0.5 size-4 shrink-0" />
                            <span>{error}</span>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div>
                        <label
                          htmlFor="waitlist-name"
                          className="mb-1.5 block text-xs font-bold text-[#111614]"
                        >
                          Full name
                        </label>
                        <input
                          id="waitlist-name"
                          type="text"
                          required
                          maxLength={80}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Samuel Damilare"
                          className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] px-4 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none sm:text-xs"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="waitlist-email"
                          className="mb-1.5 block text-xs font-bold text-[#111614]"
                        >
                          Email address
                        </label>
                        <input
                          id="waitlist-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] px-4 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none sm:text-xs"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="waitlist-contact"
                          className="mb-1.5 flex items-center justify-between text-xs font-bold text-[#111614]"
                        >
                          <span>WhatsApp or Telegram</span>
                          <span className="text-[11px] font-medium text-[#7A827D]">
                            Optional
                          </span>
                        </label>
                        <div className="relative">
                          <MessageCircle className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#6B726D]" />
                          <input
                            id="waitlist-contact"
                            type="text"
                            maxLength={80}
                            value={contactHandle}
                            onChange={(e) => setContactHandle(e.target.value)}
                            placeholder="e.g. +234 801 234 5678 or @yourhandle"
                            className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] pl-10 pr-4 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none sm:text-xs"
                          />
                        </div>
                      </div>

                      <motion.button
                        type="submit"
                        whileTap={!submitting ? { scale: 0.98 } : undefined}
                        disabled={submitting}
                        className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0B5B37] px-6 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:opacity-60 cursor-pointer"
                      >
                        <span>
                          {submitting
                            ? 'Reserving your spot...'
                            : role === 'TRADER'
                              ? 'Join Leader Waitlist'
                              : 'Join Copier Waitlist'}
                        </span>
                        {!submitting && <ArrowRight className="size-4" />}
                      </motion.button>

                      <p className="text-center text-[11px] leading-relaxed text-[#7A827D]">
                        No spam. We&apos;ll only email you when your early access
                        spot opens. Trading has risk.
                      </p>
                    </form>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        </main>

        {/* Minimal Footer */}
        <footer className="border-t border-[#E7E2D5] bg-[#FAF7F0] py-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 text-xs text-[#6B726D] sm:px-6 lg:px-8">
            <span>© {new Date().getFullYear()} Phollo. All rights reserved.</span>
            <div className="flex items-center gap-4">
              <Link href="/terms" className="hover:text-[#0B5B37]">
                Terms
              </Link>
              <Link href="/privacy" className="hover:text-[#0B5B37]">
                Privacy
              </Link>
              <Link href="/risk-warning" className="hover:text-[#0B5B37]">
                Risk Warning
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
