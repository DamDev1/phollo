'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import AdminShell from '@/components/admin/AdminShell';
import { Spinner } from '@/components/ui';

interface WaitlistItem {
  id: string;
  name: string;
  email: string;
  role: 'COPIER' | 'TRADER';
  contactHandle: string;
  status: 'WAITING' | 'INVITED' | 'JOINED';
  referralCode: string;
  referredBy: string;
  referralsCount: number;
  position: number;
  invitedAt: string | null;
  createdAt: string;
}

interface WaitlistCounts {
  total: number;
  waiting: number;
  invited: number;
  joined: number;
  copiers: number;
  traders: number;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function AdminWaitlistPage() {
  const [entries, setEntries] = useState<WaitlistItem[]>([]);
  const [counts, setCounts] = useState<WaitlistCounts>({
    total: 0,
    waiting: 0,
    invited: 0,
    joined: 0,
    copiers: 0,
    traders: 0,
  });
  const [waitlistModeEnabled, setWaitlistModeEnabled] = useState(false);
  const [signupsDisabled, setSignupsDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);
  const [togglingSignups, setTogglingSignups] = useState(false);
  const [batchInviting, setBatchInviting] = useState(false);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [roleFilter, setRoleFilter] = useState<'ALL' | 'COPIER' | 'TRADER'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'WAITING' | 'INVITED' | 'JOINED'>('ALL');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadWaitlist = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/waitlist', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setEntries(Array.isArray(data.entries) ? data.entries : []);
        if (data.counts) setCounts(data.counts);
        setWaitlistModeEnabled(Boolean(data.waitlistModeEnabled));
        setSignupsDisabled(Boolean(data.signupsDisabled));
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadWaitlist();
    });
  }, [loadWaitlist]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadWaitlist();
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleMode = async () => {
    setTogglingMode(true);
    setFeedback(null);
    try {
      const next = !waitlistModeEnabled;
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'TOGGLE_WAITLIST_MODE', enabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update Waitlist Mode.');
      setWaitlistModeEnabled(Boolean(data.waitlistModeEnabled));
      setFeedback({ type: 'success', text: data.message });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle Waitlist Mode.',
      });
    } finally {
      setTogglingMode(false);
    }
  };

  const handleToggleSignups = async () => {
    setTogglingSignups(true);
    setFeedback(null);
    try {
      const nextDisabled = !signupsDisabled;
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOGGLE_SIGNUPS_DISABLED',
          disabled: nextDisabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update signup status.');
      setSignupsDisabled(Boolean(data.signupsDisabled));
      setFeedback({ type: 'success', text: data.message });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update signup status.',
      });
    } finally {
      setTogglingSignups(false);
    }
  };

  const handleInviteOne = async (entry: WaitlistItem) => {
    setBusyEntryId(entry.id);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'INVITE_ONE', entryId: entry.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to invite user.');
      setFeedback({ type: 'success', text: data.message });
      await loadWaitlist();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to invite user.',
      });
    } finally {
      setBusyEntryId(null);
    }
  };

  const handleInviteBatch = async (count: number) => {
    setBatchInviting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'INVITE_BATCH',
          count,
          role: roleFilter,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Batch invite failed.');
      setFeedback({ type: 'success', text: data.message });
      await loadWaitlist();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Batch invite failed.',
      });
    } finally {
      setBatchInviting(false);
    }
  };

  const handleDelete = async (entry: WaitlistItem) => {
    setBusyEntryId(entry.id);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE', entryId: entry.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to remove entry.');
      setFeedback({ type: 'success', text: data.message });
      await loadWaitlist();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove entry.',
      });
    } finally {
      setBusyEntryId(null);
    }
  };

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (roleFilter !== 'ALL' && e.role !== roleFilter) return false;
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.contactHandle.toLowerCase().includes(q) ||
        e.referralCode.toLowerCase().includes(q)
      );
    });
  }, [entries, roleFilter, statusFilter, search]);

  const handleCopyWaitlistUrl = async () => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://phollo.app';
    try {
      await navigator.clipboard.writeText(`${origin}/waitlist`);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Position',
      'Name',
      'Email',
      'Role',
      'WhatsApp/Telegram',
      'Status',
      'Referrals',
      'Joined At',
    ];
    const escapeCell = (v: string | number) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredEntries.map((e) =>
      [
        e.position,
        e.name,
        e.email,
        e.role,
        e.contactHandle,
        e.status,
        e.referralsCount,
        e.createdAt,
      ]
        .map(escapeCell)
        .join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `phollo-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AdminShell maxWidthClass="max-w-6xl">
      <div className="space-y-6">
        {/* Header */}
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
              <span className="font-bold text-[#111614]">Waitlist</span>
            </nav>
            <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#111614] sm:text-3xl">
              Waitlist &amp; Early Access
            </h1>
            <p className="mt-1 text-xs text-[#5F6862] sm:text-sm">
              Track signups by role, send wave invites via email, and control
              whether homepage buttons route to `/waitlist`.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyWaitlistUrl()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] cursor-pointer"
            >
              {copiedUrl ? (
                <>
                  <Check className="size-3.5 text-[#0B5B37]" />
                  <span>Copied /waitlist</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5 text-[#0B5B37]" />
                  <span>Copy waitlist link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredEntries.length === 0}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] disabled:opacity-40 cursor-pointer"
            >
              <Download className="size-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3.5 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Waitlist Mode & Stop Signups Controls */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="flex flex-col justify-between gap-4 rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-2xl ${
                  waitlistModeEnabled
                    ? 'bg-[#E8F4ED] text-[#0B5B37]'
                    : 'bg-[#FAF7F0] text-[#5F6862]'
                }`}
              >
                <Sparkles className="size-5" />
              </span>
              <div className="text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-sm font-extrabold text-[#111614]">
                    Homepage Waitlist Mode
                  </p>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                      waitlistModeEnabled
                        ? 'bg-[#DFF2E7] text-[#0B5B37]'
                        : 'bg-[#EFEAD8] text-[#5E521C]'
                    }`}
                  >
                    {waitlistModeEnabled ? 'ON' : 'OFF'}
                  </span>
                </div>
                <p className="mt-1 leading-relaxed text-[#5F6862]">
                  {waitlistModeEnabled
                    ? 'Homepage buttons send visitors to /waitlist.'
                    : 'Homepage buttons point directly to open signup.'}
                </p>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={!togglingMode ? { scale: 0.97 } : undefined}
              disabled={togglingMode}
              onClick={() => void handleToggleMode()}
              className={`inline-flex h-10 shrink-0 items-center justify-center rounded-full px-4 text-xs font-extrabold shadow-xs transition-colors disabled:opacity-50 cursor-pointer ${
                waitlistModeEnabled
                  ? 'border border-[#DDD7C8] bg-white text-[#111614] hover:bg-[#FAF7F0]'
                  : 'bg-[#0B5B37] text-white hover:bg-[#09472B]'
              }`}
            >
              {togglingMode
                ? 'Updating...'
                : waitlistModeEnabled
                  ? 'Turn OFF'
                  : 'Turn ON'}
            </motion.button>
          </section>

          <section
            className={`flex flex-col justify-between gap-4 rounded-3xl border bg-white p-5 shadow-xs sm:flex-row sm:items-center ${
              signupsDisabled ? 'border-[#F5C6C2]' : 'border-[#E7E1D3]'
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-2xl ${
                  signupsDisabled
                    ? 'bg-[#FDF1F1] text-[#C93B2B]'
                    : 'bg-[#E8F4ED] text-[#0B5B37]'
                }`}
              >
                <Lock className="size-5" />
              </span>
              <div className="text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-sm font-extrabold text-[#111614]">
                    Stop New Signups
                  </p>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                      signupsDisabled
                        ? 'bg-[#FDF1F1] text-[#C93B2B]'
                        : 'bg-[#DFF2E7] text-[#0B5B37]'
                    }`}
                  >
                    {signupsDisabled ? 'PAUSED' : 'OPEN'}
                  </span>
                </div>
                <p className="mt-1 leading-relaxed text-[#5F6862]">
                  {signupsDisabled
                    ? 'Public signups blocked. Existing users & Invited emails still work.'
                    : 'Anyone can currently create a new account on /signup.'}
                </p>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={!togglingSignups ? { scale: 0.97 } : undefined}
              disabled={togglingSignups}
              onClick={() => void handleToggleSignups()}
              className={`inline-flex h-10 shrink-0 items-center justify-center rounded-full px-4 text-xs font-extrabold shadow-xs transition-colors disabled:opacity-50 cursor-pointer ${
                signupsDisabled
                  ? 'bg-[#0B5B37] text-white hover:bg-[#09472B]'
                  : 'bg-[#C93B2B] text-white hover:bg-[#A82D20]'
              }`}
            >
              {togglingSignups
                ? 'Updating...'
                : signupsDisabled
                  ? 'Reopen'
                  : 'Stop Signups'}
            </motion.button>
          </section>
        </div>

        {/* Feedback */}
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

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          <div className="rounded-3xl border border-[#E7E1D3] bg-white p-4 shadow-xs sm:p-5">
            <span className="text-xs font-semibold text-[#6B726D]">
              Total signups
            </span>
            <p className="mt-1.5 font-display font-mono-nums text-3xl font-extrabold text-[#111614]">
              {counts.total}
            </p>
            <p className="mt-1 text-[11px] text-[#6B726D]">
              {counts.copiers} copiers · {counts.traders} leaders
            </p>
          </div>

          <div className="rounded-3xl border border-[#E7E1D3] bg-white p-4 shadow-xs sm:p-5">
            <span className="text-xs font-semibold text-[#6B726D]">Waiting</span>
            <p className="mt-1.5 font-display font-mono-nums text-3xl font-extrabold text-[#92610B]">
              {counts.waiting}
            </p>
            <p className="mt-1 text-[11px] text-[#6B726D]">
              Ready for next wave invite
            </p>
          </div>

          <div className="rounded-3xl border border-[#E7E1D3] bg-white p-4 shadow-xs sm:p-5">
            <span className="text-xs font-semibold text-[#6B726D]">Invited</span>
            <p className="mt-1.5 font-display font-mono-nums text-3xl font-extrabold text-[#0B5B37]">
              {counts.invited}
            </p>
            <p className="mt-1 text-[11px] text-[#6B726D]">
              Invite email sent
            </p>
          </div>

          <div className="rounded-3xl border border-[#E7E1D3] bg-white p-4 shadow-xs sm:p-5">
            <span className="text-xs font-semibold text-[#6B726D]">Joined</span>
            <p className="mt-1.5 font-display font-mono-nums text-3xl font-extrabold text-[#0B5B37]">
              {counts.joined}
            </p>
            <p className="mt-1 text-[11px] text-[#6B726D]">
              Created a Phollo account
            </p>
          </div>
        </div>

        {/* Filters + Batch Invite */}
        <section className="overflow-hidden rounded-3xl border border-[#E7E1D3] bg-white shadow-xs">
          <div className="flex flex-col justify-between gap-3 border-b border-[#F1ECE1] p-4 sm:flex-row sm:items-center sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#6B726D]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email, handle..."
                  className="h-9 w-56 rounded-full border border-[#DDD7C8] bg-[#FAF7F0] pl-9 pr-3 text-xs text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none"
                />
              </div>

              <select
                value={roleFilter}
                onChange={(e) =>
                  setRoleFilter(e.target.value as 'ALL' | 'COPIER' | 'TRADER')
                }
                aria-label="Filter by role"
                className="h-9 rounded-full border border-[#DDD7C8] bg-[#FAF7F0] px-3 text-xs font-bold text-[#111614] focus:border-[#0B5B37] focus:outline-none cursor-pointer"
              >
                <option value="ALL">All roles</option>
                <option value="COPIER">Copy Traders</option>
                <option value="TRADER">Real Traders</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value as 'ALL' | 'WAITING' | 'INVITED' | 'JOINED'
                  )
                }
                aria-label="Filter by status"
                className="h-9 rounded-full border border-[#DDD7C8] bg-[#FAF7F0] px-3 text-xs font-bold text-[#111614] focus:border-[#0B5B37] focus:outline-none cursor-pointer"
              >
                <option value="ALL">All statuses</option>
                <option value="WAITING">Waiting</option>
                <option value="INVITED">Invited</option>
                <option value="JOINED">Joined</option>
              </select>
            </div>

            {counts.waiting > 0 && (
              <motion.button
                type="button"
                whileTap={!batchInviting ? { scale: 0.97 } : undefined}
                disabled={batchInviting}
                onClick={() => void handleInviteBatch(10)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#F7C948] px-4 text-xs font-extrabold text-[#111614] shadow-xs transition-colors hover:bg-[#EFC03B] disabled:opacity-50 cursor-pointer"
              >
                <Send className="size-3.5" />
                <span>
                  {batchInviting
                    ? 'Sending wave invites...'
                    : `Invite next 10${roleFilter === 'ALL' ? '' : roleFilter === 'TRADER' ? ' leaders' : ' copiers'}`}
                </span>
              </motion.button>
            )}
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-[#6B726D]">
              <Spinner size="md" />
              <span>Loading waitlist entries...</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
              <Users className="size-9 text-[#B7B0A0]" />
              <p className="text-sm font-extrabold text-[#111614]">
                No waitlist signups yet
              </p>
              <p className="max-w-sm text-xs text-[#6B726D]">
                Share your public `/waitlist` link on WhatsApp, Telegram, or X
                to start collecting early-access signups.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EFEAE0] bg-[#FAF7F0]/70 text-[11px] font-bold text-[#6B726D]">
                    <th className="py-3.5 pl-6 pr-3">#</th>
                    <th className="px-3 py-3.5">Person</th>
                    <th className="px-3 py-3.5">Role</th>
                    <th className="px-3 py-3.5">WhatsApp / Telegram</th>
                    <th className="px-3 py-3.5">Referrals</th>
                    <th className="px-3 py-3.5">Status</th>
                    <th className="px-3 py-3.5">Date</th>
                    <th className="py-3.5 pl-3 pr-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE1]">
                  {filteredEntries.map((entry) => {
                    const isBusy = busyEntryId === entry.id;
                    return (
                      <tr
                        key={entry.id}
                        className="transition-colors hover:bg-[#FAF7F0]/70"
                      >
                        <td className="py-3.5 pl-6 pr-3 font-mono-nums font-bold text-[#6B726D]">
                          #{entry.position}
                        </td>
                        <td className="px-3 py-3.5">
                          <p className="font-extrabold text-[#111614]">
                            {entry.name}
                          </p>
                          <p className="text-[11px] text-[#6B726D]">
                            {entry.email}
                          </p>
                        </td>
                        <td className="px-3 py-3.5">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                              entry.role === 'TRADER'
                                ? 'bg-[#FEF3C7] text-[#92610B]'
                                : 'bg-[#E8F4ED] text-[#0B5B37]'
                            }`}
                          >
                            {entry.role === 'TRADER'
                              ? 'Real Trader'
                              : 'Copy Trader'}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 font-mono-nums text-[#4F5852]">
                          {entry.contactHandle || '—'}
                        </td>
                        <td className="px-3 py-3.5 font-mono-nums font-bold text-[#111614]">
                          {entry.referralsCount}
                        </td>
                        <td className="px-3 py-3.5">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                              entry.status === 'JOINED'
                                ? 'bg-[#DFF2E7] text-[#0B5B37]'
                                : entry.status === 'INVITED'
                                  ? 'bg-[#E0F2FE] text-[#0369A1]'
                                  : 'bg-[#F3EFE4] text-[#5F6862]'
                            }`}
                          >
                            {entry.status === 'JOINED'
                              ? 'Joined'
                              : entry.status === 'INVITED'
                                ? 'Invited'
                                : 'Waiting'}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-[#6B726D]">
                          {formatDate(entry.createdAt)}
                        </td>
                        <td className="py-3.5 pl-3 pr-6 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {entry.status !== 'JOINED' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleInviteOne(entry)}
                                className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0B5B37] px-3 text-[11px] font-extrabold text-white transition-colors hover:bg-[#09472B] disabled:opacity-50 cursor-pointer"
                              >
                                <Mail className="size-3" />
                                <span>
                                  {entry.status === 'INVITED'
                                    ? 'Resend'
                                    : 'Invite'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(entry)}
                              aria-label={`Remove ${entry.name}`}
                              className="inline-flex size-8 items-center justify-center rounded-full border border-[#F5C6C2] bg-white text-[#C93B2B] transition-colors hover:bg-[#FDF1F1] disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
