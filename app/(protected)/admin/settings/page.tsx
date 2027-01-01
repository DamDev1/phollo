'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Lock,
  Mail,
  Megaphone,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import AdminShell from '@/components/admin/AdminShell';
import AdminTwoFactorCard from '@/components/admin/AdminTwoFactorCard';
import { Spinner } from '@/components/ui';
import { AnnouncementTone, PlatformSettingsConfig } from '@/types';

const ANNOUNCEMENT_PRESETS: Array<{
  label: string;
  tone: AnnouncementTone;
  title: string;
  message: string;
}> = [
  {
    label: 'Update in progress (Lock site)',
    tone: 'warning',
    title: 'Phollo is Updating Right Now',
    message:
      'We are rolling out a quick platform update. The site is temporarily paused for a few minutes while we deploy. Once we are back, open My Agents (or My Strategy for Leaders) and tap Start Agent if your MT5 shows offline.',
  },
  {
    label: 'Scheduled maintenance',
    tone: 'warning',
    title: 'Brief Maintenance Underway',
    message:
      'We are upgrading our trade-copying servers to keep execution fast and reliable. Please check back in a few minutes — this screen will unlock automatically as soon as we finish.',
  },
  {
    label: 'Finalizing update',
    tone: 'info',
    title: 'Wrapping Up Platform Update',
    message:
      'Almost done! We are verifying all systems before reopening Phollo. Stay on this page and it will unlock automatically in a moment.',
  },
];

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<PlatformSettingsConfig>({
    platformFeePercent: 10,
    maxCopiersPerTrader: 5,
    maxAllowedDrawdownPercent: 30,
    minProbationTrades: 3,
    minProbationGainPercent: 10,
    autoApproveAfterHours: 24,
    syncAgentMonthlyPrice: 10,
    maxAgentsPerUser: 3,
    waitlistModeEnabled: false,
    signupsDisabled: false,
    announcementEnabled: false,
    announcementTitle: '',
    announcementMessage: '',
    announcementTone: 'warning',
  });
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);
  const [togglingWaitlist, setTogglingWaitlist] = useState(false);
  const [togglingSignups, setTogglingSignups] = useState(false);
  const [sendEmailToUsers, setSendEmailToUsers] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchSettings = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.settings) setSettings(data.settings);
      }
    } catch {
      // ignore
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchSettings();
    });
  }, [fetchSettings]);

  const handleToggleWaitlistMode = async () => {
    setTogglingWaitlist(true);
    setFeedback(null);
    try {
      const next = !settings.waitlistModeEnabled;
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'TOGGLE_WAITLIST_MODE', enabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update Waitlist Mode.');
      }
      setSettings((s) => ({
        ...s,
        waitlistModeEnabled: Boolean(data.waitlistModeEnabled),
      }));
      setFeedback({ type: 'success', text: data.message });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update Waitlist Mode.',
      });
    } finally {
      setTogglingWaitlist(false);
    }
  };

  const handleToggleSignups = async () => {
    setTogglingSignups(true);
    setFeedback(null);
    try {
      const nextDisabled = !settings.signupsDisabled;
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOGGLE_SIGNUPS_DISABLED',
          disabled: nextDisabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update signup status.');
      }
      setSettings((s) => ({
        ...s,
        signupsDisabled: Boolean(data.signupsDisabled),
      }));
      setFeedback({ type: 'success', text: data.message });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update signup status.',
      });
    } finally {
      setTogglingSignups(false);
    }
  };

  const handleSaveAnnouncement = async (options?: {
    nextEnabled?: boolean;
    sendEmail?: boolean;
    emailMode?: 'MAINTENANCE' | 'UPDATE_COMPLETE' | 'NOTICE';
  }) => {
    const enabled =
      typeof options?.nextEnabled === 'boolean'
        ? options.nextEnabled
        : Boolean(settings.announcementEnabled);
    const shouldEmail =
      typeof options?.sendEmail === 'boolean'
        ? options.sendEmail
        : sendEmailToUsers;

    setSavingAnnouncement(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_ANNOUNCEMENT',
          announcementEnabled: enabled,
          announcementTitle: settings.announcementTitle || '',
          announcementMessage: settings.announcementMessage || '',
          announcementTone: settings.announcementTone || 'warning',
          sendEmailToUsers: shouldEmail,
          ...(options?.emailMode ? { emailMode: options.emailMode } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save announcement');
      }
      if (data.settings) setSettings(data.settings);
      setFeedback({
        type: 'success',
        text: data.message || 'Announcement updated.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Failed to save announcement',
      });
    } finally {
      setSavingAnnouncement(false);
    }
  };

  const handleSendUpdateEmailOnly = async () => {
    setSavingAnnouncement(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SEND_PLATFORM_UPDATE_EMAIL',
          announcementTitle: settings.announcementTitle || '',
          announcementMessage: settings.announcementMessage || '',
          announcementTone: settings.announcementTone || 'warning',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to email users');
      }
      setFeedback({
        type: 'success',
        text: data.message || 'Update email sent to all active users.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to email users',
      });
    } finally {
      setSavingAnnouncement(false);
    }
  };

  const tone: AnnouncementTone = settings.announcementTone || 'warning';

  return (
    <AdminShell maxWidthClass="max-w-4xl">
      <div className="space-y-6">
        {/* Breadcrumb & Header */}
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#6B726D]"
            >
              <Link href="/admin" className="hover:text-[#0B5B37]">
                Admin
              </Link>
              <ChevronRight className="size-3.5" />
              <span className="font-bold text-[#111614]">Admin Settings</span>
            </nav>

            <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#111614] sm:text-3xl">
              Admin Settings &amp; Security
            </h1>
            <p className="mt-1 text-xs text-[#5F6862] sm:text-sm">
              Manage Admin Two-Factor Authentication (2FA) and site-wide
              maintenance or update lockout notices.
            </p>
          </div>

          <Link
            href="/admin/rules"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
          >
            <Sliders className="size-3.5 text-[#0B5B37]" />
            <span>Platform Rules</span>
          </Link>
        </div>

        {/* Admin Two-Factor Authentication (Google Authenticator / Authy) */}
        <AdminTwoFactorCard />

        {/* Waitlist Mode Quick Control */}
        <section className="flex flex-col justify-between gap-4 rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:p-6">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-2xl ${
                settings.waitlistModeEnabled
                  ? 'bg-[#E8F4ED] text-[#0B5B37]'
                  : 'bg-[#FEF3C7] text-[#92610B]'
              }`}
            >
              <Sparkles className="size-5" />
            </span>
            <div className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-extrabold text-[#111614]">
                  Waitlist Mode
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                    settings.waitlistModeEnabled
                      ? 'bg-[#DFF2E7] text-[#0B5B37]'
                      : 'bg-[#EFEAD8] text-[#5E521C]'
                  }`}
                >
                  {settings.waitlistModeEnabled
                    ? 'ON · Homepage → /waitlist'
                    : 'OFF · Open Testing'}
                </span>
              </div>
              <p className="mt-1 leading-relaxed text-[#5F6862]">
                `/waitlist` is always live to collect leads. Turn this ON when
                you want homepage buttons to send new visitors to `/waitlist`
                (testers can still log in and invited users can still sign up).
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/admin/waitlist"
              className="inline-flex h-10 items-center justify-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
            >
              Manage waitlist
            </Link>
            <button
              type="button"
              disabled={togglingWaitlist}
              onClick={() => void handleToggleWaitlistMode()}
              className={`inline-flex h-10 items-center justify-center rounded-full px-5 text-xs font-extrabold shadow-xs transition-colors disabled:opacity-50 cursor-pointer ${
                settings.waitlistModeEnabled
                  ? 'border border-[#DDD7C8] bg-[#FAF7F0] text-[#111614] hover:bg-[#EFEAD8]'
                  : 'bg-[#0B5B37] text-white hover:bg-[#09472B]'
              }`}
            >
              {togglingWaitlist
                ? 'Updating...'
                : settings.waitlistModeEnabled
                  ? 'Turn OFF'
                  : 'Turn ON'}
            </button>
          </div>
        </section>

        {/* Pause / Stop Public Signups Control */}
        <section
          className={`flex flex-col justify-between gap-4 rounded-3xl border bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:p-6 ${
            settings.signupsDisabled ? 'border-[#F5C6C2]' : 'border-[#E7E1D3]'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-2xl ${
                settings.signupsDisabled
                  ? 'bg-[#FDF1F1] text-[#C93B2B]'
                  : 'bg-[#E8F4ED] text-[#0B5B37]'
              }`}
            >
              <Lock className="size-5" />
            </span>
            <div className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-extrabold text-[#111614]">
                  Stop New Signups
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                    settings.signupsDisabled
                      ? 'bg-[#FDF1F1] text-[#C93B2B]'
                      : 'bg-[#DFF2E7] text-[#0B5B37]'
                  }`}
                >
                  {settings.signupsDisabled
                    ? 'PAUSED · Public Signup Blocked'
                    : 'OPEN · Accepting Signups'}
                </span>
              </div>
              <p className="mt-1 leading-relaxed text-[#5F6862]">
                Stops new public accounts from registering on `/signup` (and
                redirects them to `/waitlist`). Existing users can still log in,
                and anyone you explicitly Invite from `/admin/waitlist` can
                still register.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={togglingSignups}
            onClick={() => void handleToggleSignups()}
            className={`inline-flex h-10 shrink-0 items-center justify-center rounded-full px-5 text-xs font-extrabold shadow-xs transition-colors disabled:opacity-50 cursor-pointer ${
              settings.signupsDisabled
                ? 'bg-[#0B5B37] text-white hover:bg-[#09472B]'
                : 'bg-[#C93B2B] text-white hover:bg-[#A82D20]'
            }`}
          >
            {togglingSignups
              ? 'Updating...'
              : settings.signupsDisabled
                ? 'Reopen Signups'
                : 'Stop Signups'}
          </button>
        </section>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold ${
              feedback.type === 'success'
                ? 'border-[#D8E9DF] bg-[#E8F4ED] text-[#0B5B37]'
                : 'border-[#F5C6C2] bg-[#FDF1F1] text-[#C93B2B]'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="size-4 shrink-0" />
              ) : (
                <AlertCircle className="size-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss"
              className="rounded-full p-1 hover:bg-black/5 cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* Full-Screen Maintenance / Update Lockout Screen */}
        {loadingSettings ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-[#E7E1D3] bg-white py-14 text-xs text-[#6B726D]">
            <Spinner size="md" />
            <span>Loading maintenance settings...</span>
          </div>
        ) : (
          <section className="rounded-3xl border-[1.5px] border-[#F3D56A] bg-white p-5 shadow-xs sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F1ECE1] pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#92610B]">
                  <Megaphone className="size-5" />
                </span>
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#111614]">
                    Full-Screen Update Lockout Screen
                  </h2>
                  <p className="text-xs text-[#6B726D]">
                    When turned ON, a full-screen update overlay blocks Copiers,
                    Leaders, and visitors from using the site until you turn it
                    OFF. Admin pages stay unlocked for you.
                  </p>
                </div>
              </div>

              {/* Live Status Toggle */}
              <button
                type="button"
                onClick={() =>
                  setSettings((s) => ({
                    ...s,
                    announcementEnabled: !s.announcementEnabled,
                  }))
                }
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-colors cursor-pointer ${
                  settings.announcementEnabled
                    ? 'bg-[#0B5B37] text-white'
                    : 'bg-[#EDE7D7] text-[#525B56]'
                }`}
              >
                <span
                  className={`size-2 rounded-full ${
                    settings.announcementEnabled
                      ? 'bg-[#F7C948]'
                      : 'bg-[#8A928C]'
                  }`}
                />
                <span>
                  {settings.announcementEnabled
                    ? 'Site Locked (ON)'
                    : 'Site Open (OFF)'}
                </span>
              </button>
            </div>

            {/* Quick Templates */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-[#6B726D]">
                Quick fill:
              </span>
              {ANNOUNCEMENT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setSettings((s) => ({
                      ...s,
                      announcementEnabled: true,
                      announcementTone: preset.tone,
                      announcementTitle: preset.title,
                      announcementMessage: preset.message,
                    }))
                  }
                  className="rounded-full border border-[#DDD7C8] bg-[#FAF7F0] px-3 py-1 text-[11px] font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-bold text-[#111614]">
                    Banner title
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={settings.announcementTitle || ''}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        announcementTitle: e.target.value,
                      }))
                    }
                    placeholder="e.g. Scheduled Update Coming Soon"
                    className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] px-4 text-xs font-semibold text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#111614]">
                    Banner style
                  </label>
                  <select
                    value={tone}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        announcementTone: e.target.value as AnnouncementTone,
                      }))
                    }
                    className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] px-4 text-xs font-bold text-[#111614] focus:border-[#0B5B37] focus:bg-white focus:outline-none cursor-pointer"
                  >
                    <option value="warning">Warning (Upcoming update)</option>
                    <option value="success">Success (Update complete)</option>
                    <option value="info">Info (General notice)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#111614]">
                  Message shown to users
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={settings.announcementMessage || ''}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      announcementMessage: e.target.value,
                    }))
                  }
                  placeholder="Write what users should know about the upcoming update or restart..."
                  className="w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] p-3.5 text-xs leading-relaxed text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none"
                />
              </div>

              {/* Live Preview */}
              {(settings.announcementTitle || settings.announcementMessage) && (
                <div className="space-y-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#6B726D]">
                    Live full-screen user preview
                  </span>
                  <div className="overflow-hidden rounded-3xl border border-[#E7E1D3] bg-white shadow-sm">
                    <div className="bg-[#0B5B37] px-5 py-4 text-white">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-base font-extrabold">
                          Phollo<span className="text-[#F5B700]">.</span>
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                            tone === 'success'
                              ? 'bg-[#E5F4EC] text-[#0B5B37]'
                              : tone === 'info'
                                ? 'bg-white/15 text-white'
                                : 'bg-[#F7C948] text-[#111614]'
                          }`}
                        >
                          {tone === 'success' ? (
                            <CheckCircle2 className="size-3" />
                          ) : tone === 'warning' ? (
                            <AlertTriangle className="size-3" />
                          ) : (
                            <Megaphone className="size-3" />
                          )}
                          <span>
                            {tone === 'success'
                              ? 'Finalizing update'
                              : tone === 'info'
                                ? 'Platform notice'
                                : 'Update in progress'}
                          </span>
                        </span>
                      </div>
                      <p className="mt-2.5 font-display text-lg font-extrabold tracking-tight text-white">
                        {settings.announcementTitle ||
                          'Phollo is Updating Right Now'}
                      </p>
                    </div>
                    <div className="space-y-2 px-5 py-4 text-xs text-[#2C3530]">
                      <p className="whitespace-pre-line leading-relaxed">
                        {settings.announcementMessage ||
                          'Your update notice will appear here while the site is paused.'}
                      </p>
                      <p className="text-[11px] font-medium text-[#7A827D]">
                        Blocks the full screen · No close button · Unlocks
                        automatically within 15s after you turn it off.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Email Broadcast Toggle */}
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#E7E1D3] bg-[#FAF7F0] p-3.5 transition-colors hover:border-[#0B5B37]/40">
                <input
                  type="checkbox"
                  checked={sendEmailToUsers}
                  onChange={(e) => setSendEmailToUsers(e.target.checked)}
                  className="mt-0.5 size-4 rounded border-[#DDD7C8] accent-[#0B5B37] cursor-pointer"
                />
                <div className="min-w-0 flex-1 text-xs">
                  <span className="flex items-center gap-1.5 font-extrabold text-[#111614]">
                    <Mail className="size-3.5 text-[#0B5B37]" />
                    <span>
                      Email all active Leaders &amp; Copiers about this
                      maintenance / update
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-relaxed text-[#6B726D]">
                    Sends a branded Phollo maintenance or update email to every
                    active user so they know right away (even if they
                    aren&rsquo;t on the site).
                  </span>
                </div>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                {settings.announcementEnabled ? (
                  <>
                    <button
                      type="button"
                      disabled={savingAnnouncement}
                      onClick={() =>
                        void handleSaveAnnouncement({
                          nextEnabled: false,
                          sendEmail: false,
                        })
                      }
                      className="h-10 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#525B56] transition-colors hover:bg-[#FAF7F0] disabled:opacity-50 cursor-pointer"
                    >
                      Unlock silently
                    </button>

                    <button
                      type="button"
                      disabled={savingAnnouncement}
                      onClick={() =>
                        void handleSaveAnnouncement({
                          nextEnabled: false,
                          sendEmail: true,
                          emailMode: 'UPDATE_COMPLETE',
                        })
                      }
                      className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#F7C948] px-5 text-xs font-extrabold text-[#111614] shadow-xs transition-colors hover:bg-[#EFC03B] disabled:opacity-50 cursor-pointer"
                    >
                      <Mail className="size-3.5" />
                      <span>Unlock &amp; email &ldquo;Back Online&rdquo;</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={
                      savingAnnouncement ||
                      !settings.announcementMessage?.trim()
                    }
                    onClick={() => void handleSendUpdateEmailOnly()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#0B5B37]/30 bg-white px-4 text-xs font-extrabold text-[#0B5B37] transition-colors hover:bg-[#E8F4ED] disabled:opacity-50 cursor-pointer"
                  >
                    <Mail className="size-3.5" />
                    <span>Email users only (keep site open)</span>
                  </button>
                )}

                <motion.button
                  type="button"
                  whileTap={!savingAnnouncement ? { scale: 0.98 } : undefined}
                  disabled={savingAnnouncement}
                  onClick={() => void handleSaveAnnouncement()}
                  className="h-10 rounded-full bg-[#0B5B37] px-6 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:opacity-50 cursor-pointer"
                >
                  {savingAnnouncement
                    ? 'Sending & saving...'
                    : settings.announcementEnabled
                      ? sendEmailToUsers
                        ? 'Lock site & email users'
                        : 'Lock site (no email)'
                      : sendEmailToUsers
                        ? 'Save & email users'
                        : 'Save notice'}
                </motion.button>
              </div>
            </div>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
