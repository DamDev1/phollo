'use client';

import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { Spinner } from '@/components/ui';

interface SetupState {
  secret: string;
  otpauthUri: string;
  setupToken: string;
  qrDataUrl: string;
}

export default function AdminTwoFactorCard() {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [enabledAt, setEnabledAt] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState('');

  const [setup, setSetup] = useState<SetupState | null>(null);
  const [startingSetup, setStartingSetup] = useState(false);
  const [verifyCode, setVerifyCode] = useState('');
  const [enabling, setEnabling] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [showDisableForm, setShowDisableForm] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disabling, setDisabling] = useState(false);

  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/security/2fa', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setEnabled(Boolean(data.enabled));
        setEnabledAt(typeof data.enabledAt === 'string' ? data.enabledAt : null);
        setAdminEmail(typeof data.adminEmail === 'string' ? data.adminEmail : '');
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadStatus();
    });
  }, [loadStatus]);

  const handleBeginSetup = async () => {
    setStartingSetup(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/security/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BEGIN_SETUP' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.otpauthUri || !data.setupToken) {
        throw new Error(data.error || 'Could not start 2FA setup.');
      }
      const qrDataUrl = await QRCode.toDataURL(String(data.otpauthUri), {
        width: 220,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#111614', light: '#FFFFFF' },
      });
      setSetup({
        secret: String(data.secret),
        otpauthUri: String(data.otpauthUri),
        setupToken: String(data.setupToken),
        qrDataUrl,
      });
      setVerifyCode('');
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to start 2FA setup.',
      });
    } finally {
      setStartingSetup(false);
    }
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    setNotice(null);
    const clean = verifyCode.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(clean)) {
      setNotice({
        type: 'error',
        text: 'Enter the 6-digit code from Google Authenticator or Authy.',
      });
      return;
    }

    setEnabling(true);
    try {
      const res = await fetch('/api/admin/security/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ENABLE',
          setupToken: setup.setupToken,
          code: clean,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to activate 2FA.');
      }
      setEnabled(true);
      setEnabledAt(typeof data.enabledAt === 'string' ? data.enabledAt : new Date().toISOString());
      setSetup(null);
      setVerifyCode('');
      setNotice({
        type: 'success',
        text: data.message || 'Admin Authenticator 2FA is now enabled.',
      });
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to activate 2FA.',
      });
    } finally {
      setEnabling(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setDisabling(true);
    try {
      const res = await fetch('/api/admin/security/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DISABLE',
          password: disablePassword,
          code: disableCode.replace(/\s+/g, '').trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to disable 2FA.');
      }
      setEnabled(false);
      setEnabledAt(null);
      setShowDisableForm(false);
      setDisablePassword('');
      setDisableCode('');
      setNotice({
        type: 'success',
        text: data.message || 'Admin 2FA has been disabled.',
      });
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disable 2FA.',
      });
    } finally {
      setDisabling(false);
    }
  };

  const handleCopySecret = async () => {
    if (!setup?.secret) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // ignore
    }
  };

  const enabledDateLabel = enabledAt
    ? new Date(enabledAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

  return (
    <section
      id="admin-2fa"
      className="overflow-hidden rounded-3xl border border-[#E7E1D3] bg-white shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1ECE1] px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span
            className={`flex size-10 shrink-0 items-center justify-center rounded-2xl ${
              enabled
                ? 'bg-[#E8F4ED] text-[#0B5B37]'
                : 'bg-[#FEF3C7] text-[#92610B]'
            }`}
          >
            <ShieldCheck className="size-5" />
          </span>
          <div>
            <h2 className="font-display text-base font-extrabold text-[#111614] sm:text-lg">
              Admin Two-Factor Authentication (2FA)
            </h2>
            <p className="text-xs text-[#5F6862]">
              Require Google Authenticator or Authy on every Admin sign-in
              {adminEmail ? ` (${adminEmail})` : ''}.
            </p>
          </div>
        </div>

        {!loading && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
              enabled
                ? 'bg-[#DFF2E7] text-[#0B5B37]'
                : 'bg-[#FEF3C7] text-[#92610B]'
            }`}
          >
            <span
              className={`size-2 rounded-full ${
                enabled ? 'bg-[#0B5B37]' : 'bg-[#D97706]'
              }`}
            />
            {enabled ? '2FA Active' : 'Not Enabled'}
          </span>
        )}
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {notice && (
          <div
            className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs font-semibold ${
              notice.type === 'success'
                ? 'border-[#D8E9DF] bg-[#E8F4ED] text-[#0B5B37]'
                : 'border-[#F5C6C2] bg-[#FDF1F1] text-[#C93B2B]'
            }`}
          >
            {notice.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2.5 py-4 text-xs font-semibold text-[#6B726D]">
            <Spinner size="sm" />
            <span>Checking Admin 2FA status...</span>
          </div>
        ) : enabled ? (
          <div className="space-y-4">
            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#D4E7DC] bg-[#F5FBF7] p-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <Smartphone className="mt-0.5 size-5 shrink-0 text-[#0B5B37]" />
                <div className="text-xs">
                  <p className="font-extrabold text-[#111614]">
                    Authenticator app is protecting your Admin Portal
                  </p>
                  <p className="mt-0.5 text-[#4F5852]">
                    {enabledDateLabel ? `Enabled on ${enabledDateLabel}. ` : ''}
                    If you ever lose your phone, you can request a backup email code
                    to <strong className="text-[#111614]">{adminEmail || 'phollo@phollo.app'}</strong> on
                    the login screen.
                  </p>
                </div>
              </div>

              {!showDisableForm && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDisableForm(true);
                    setNotice(null);
                  }}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-[#F5C6C2] bg-white px-4 text-xs font-extrabold text-[#C93B2B] transition-colors hover:bg-[#FDF1F1] cursor-pointer"
                >
                  Turn off 2FA
                </button>
              )}
            </div>

            {showDisableForm && (
              <form
                onSubmit={handleDisable}
                className="space-y-3 rounded-2xl border border-[#EFEAD8] bg-[#FAF7F0] p-4"
              >
                <p className="text-xs font-extrabold text-[#111614]">
                  Confirm your Admin password and current 6-digit code to disable 2FA
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="disable-2fa-password"
                      className="mb-1 block text-[11px] font-bold text-[#5F6862]"
                    >
                      Admin password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#6B726D]" />
                      <input
                        id="disable-2fa-password"
                        type="password"
                        required
                        value={disablePassword}
                        onChange={(e) => setDisablePassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="h-10 w-full rounded-xl border border-[#DDD7C8] bg-white pl-9 pr-3 text-xs text-[#111614] focus:border-[#0B5B37] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="disable-2fa-code"
                      className="mb-1 block text-[11px] font-bold text-[#5F6862]"
                    >
                      Current 6-digit authenticator code
                    </label>
                    <input
                      id="disable-2fa-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={disableCode}
                      onChange={(e) =>
                        setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="000000"
                      className="h-10 w-full rounded-xl border border-[#DDD7C8] bg-white px-3 text-center font-mono-nums text-sm font-extrabold tracking-[0.28em] text-[#111614] focus:border-[#0B5B37] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={disabling || disableCode.length < 6 || !disablePassword}
                    className="inline-flex h-10 items-center justify-center rounded-full bg-[#C93B2B] px-5 text-xs font-extrabold text-white transition-colors hover:bg-[#A82D20] disabled:opacity-50 cursor-pointer"
                  >
                    {disabling ? 'Disabling...' : 'Confirm disable 2FA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDisableForm(false);
                      setDisablePassword('');
                      setDisableCode('');
                    }}
                    className="inline-flex h-10 items-center justify-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#5F6862] hover:text-[#111614] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : setup ? (
          <div className="grid grid-cols-1 gap-5 rounded-2xl border border-[#E7E1D3] bg-[#FAF7F0] p-4 sm:grid-cols-12 sm:p-5">
            {/* Step 1: QR Code */}
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E7E1D3] bg-white p-4 sm:col-span-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={setup.qrDataUrl}
                alt="Scan this QR code in Google Authenticator or Authy"
                className="size-44 rounded-xl"
              />
              <p className="mt-2.5 text-center text-[11px] font-semibold text-[#5F6862]">
                Scan with Google Authenticator or Authy
              </p>
            </div>

            {/* Step 2: Manual key + Confirm 6-digit code */}
            <form
              onSubmit={handleEnable}
              className="flex flex-col justify-between space-y-4 sm:col-span-7"
            >
              <div className="space-y-3">
                <div>
                  <p className="text-xs font-extrabold text-[#111614]">
                    1. Scan the QR code (or copy the manual setup key)
                  </p>
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-[#DDD7C8] bg-white px-3 py-2">
                    <KeyRound className="size-3.5 shrink-0 text-[#0B5B37]" />
                    <code className="min-w-0 flex-1 truncate font-mono-nums text-xs font-bold text-[#111614]">
                      {setup.secret}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopySecret()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FAF7F0] px-2.5 py-1 text-[11px] font-bold text-[#0B5B37] hover:bg-[#E8F4ED] cursor-pointer"
                    >
                      {copiedSecret ? (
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
                </div>

                <div>
                  <label
                    htmlFor="setup-2fa-code"
                    className="block text-xs font-extrabold text-[#111614]"
                  >
                    2. Enter the 6-digit code shown in your app
                  </label>
                  <input
                    id="setup-2fa-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={verifyCode}
                    onChange={(e) =>
                      setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="000000"
                    className="mt-2 h-11 w-full rounded-xl border border-[#DDD7C8] bg-white px-4 text-center font-mono-nums text-base font-extrabold tracking-[0.32em] text-[#111614] focus:border-[#0B5B37] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <motion.button
                  type="submit"
                  whileTap={!enabling ? { scale: 0.98 } : undefined}
                  disabled={enabling || verifyCode.length < 6}
                  className="inline-flex h-11 items-center justify-center rounded-full bg-[#0B5B37] px-6 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:opacity-50 cursor-pointer"
                >
                  {enabling ? 'Activating...' : 'Verify & Activate 2FA'}
                </motion.button>
                <button
                  type="button"
                  onClick={() => {
                    setSetup(null);
                    setVerifyCode('');
                  }}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#5F6862] hover:text-[#111614] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#F3D56A] bg-[#FEF9E3] p-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <Smartphone className="mt-0.5 size-5 shrink-0 text-[#92610B]" />
              <div className="text-xs">
                <p className="font-extrabold text-[#111614]">
                  Protect Admin logins with Google Authenticator or Authy
                </p>
                <p className="mt-0.5 text-[#5E521C]">
                  Takes 30 seconds. Scan a QR code once, and every future Admin
                  login will ask for your 6-digit code (with email backup to{' '}
                  <strong>{adminEmail || 'phollo@phollo.app'}</strong> if you ever lose your phone).
                </p>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={!startingSetup ? { scale: 0.97 } : undefined}
              disabled={startingSetup}
              onClick={() => void handleBeginSetup()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0B5B37] px-5 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:opacity-60 cursor-pointer"
            >
              <ShieldCheck className="size-4" />
              <span>
                {startingSetup ? 'Generating QR...' : 'Set up Authenticator App'}
              </span>
            </motion.button>
          </div>
        )}
      </div>
    </section>
  );
}
