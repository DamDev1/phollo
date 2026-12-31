'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import LandingBrand from '@/components/landing/LandingBrand';
import { PholloLoader } from '@/components/ui';

export default function AdminLoginPage() {
  const router = useRouter();
  const { login, logout, user, isLoading } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');
  const [adminOtpStep, setAdminOtpStep] = useState<{
    challengeToken: string;
    maskedEmail?: string;
    emailSent?: boolean;
  } | null>(null);
  const [adminOtpInput, setAdminOtpInput] = useState('');
  const [sendingBackup, setSendingBackup] = useState(false);

  useEffect(() => {
    if (!isLoading && user?.role === 'ADMIN') {
      router.replace('/admin');
    }
  }, [user, isLoading, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoNotice('');
    if (!email || !password) {
      setError('Please enter your Admin email and password.');
      return;
    }

    setLoading(true);
    const result = await login(email, password);
    setLoading(false);

    if (result.requiresTwoFactor && result.twoFactorChallengeToken) {
      setAdminOtpStep({
        challengeToken: result.twoFactorChallengeToken,
        maskedEmail: result.maskedEmail,
      });
      setAdminOtpInput('');
      return;
    }

    if (!result.success) {
      setError(result.error || 'Invalid Admin credentials.');
      return;
    }

    if (result.role !== 'ADMIN') {
      await logout();
      setError(
        'Access denied: This login portal is restricted to the Platform Admin.'
      );
      return;
    }

    router.push('/admin');
  };

  const handleAdminOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminOtpStep) return;
    setError('');
    setInfoNotice('');

    const cleanCode = adminOtpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Please enter the 6-digit security code.');
      return;
    }

    setLoading(true);
    const result = await login(email, password, {
      twoFactorCode: cleanCode,
      twoFactorChallengeToken: adminOtpStep.challengeToken,
    });
    setLoading(false);

    if (!result.success) {
      setError(result.error || 'Invalid or expired security code.');
      return;
    }

    if (result.role !== 'ADMIN') {
      await logout();
      setError(
        'Access denied: This login portal is restricted to the Platform Admin.'
      );
      return;
    }

    setAdminOtpStep(null);
    setAdminOtpInput('');
    router.push('/admin');
  };

  const handleSendBackupEmail = async () => {
    if (!adminOtpStep || sendingBackup) return;
    setError('');
    setInfoNotice('');
    setSendingBackup(true);
    try {
      const res = await fetch('/api/auth/admin-2fa-fallback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          twoFactorChallengeToken: adminOtpStep.challengeToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.twoFactorChallengeToken) {
        setError(data.error || 'Could not email backup code.');
        return;
      }
      setAdminOtpStep((prev) =>
        prev
          ? {
              ...prev,
              challengeToken: String(data.twoFactorChallengeToken),
              maskedEmail: data.maskedEmail || prev.maskedEmail,
              emailSent: true,
            }
          : null
      );
      setInfoNotice(
        data.message || 'Backup 6-digit code emailed to your admin inbox.'
      );
    } catch {
      setError('Network error while sending backup email code.');
    } finally {
      setSendingBackup(false);
    }
  };

  if (isLoading || user?.role === 'ADMIN') {
    return <PholloLoader label="Opening admin portal..." />;
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col justify-between bg-[#FAF7F0] px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-[#111614] antialiased sm:px-8">
        {/* Top Bar */}
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LandingBrand compact />
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-extrabold text-[#92610B]">
              <ShieldCheck className="size-3" />
              <span>Admin</span>
            </span>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-3.5 py-2 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
          >
            <ArrowLeft className="size-3.5" />
            <span>Back to Home</span>
          </Link>
        </header>

        {/* Centered Card */}
        <main className="mx-auto my-8 w-full max-w-md">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden rounded-[28px] border border-[#E7E1D3] bg-white shadow-sm"
          >
            {/* Card Hero Header */}
            <div className="relative overflow-hidden bg-[#0B5B37] px-6 py-6 text-white sm:px-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 size-32 rounded-full bg-white/8"
              />
              <div className="relative flex items-center gap-3.5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#F7C948] text-[#111614] shadow-xs">
                  <ShieldCheck className="size-5" />
                </span>
                <div>
                  <span className="inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#F7C948]">
                    Restricted Access
                  </span>
                  <h1 className="mt-1 font-display text-xl font-extrabold tracking-tight text-white">
                    Admin Control Portal
                  </h1>
                </div>
              </div>
              <p className="relative mt-2.5 text-xs leading-relaxed text-white/80">
                Sign in with your dedicated Admin credentials to review live MT5
                verification, approve Leaders, and manage payouts.
              </p>
            </div>

            {/* Form Body */}
            <div className="p-6 sm:p-7">
              <AnimatePresence initial={false}>
                {error && (
                  <motion.div
                    key="admin-login-error"
                    role="alert"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="mb-5 flex items-start gap-2.5 rounded-2xl border border-[#F5C6C2] bg-[#FDF1F1] px-3.5 py-3 text-xs font-semibold text-[#C93B2B]"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              {adminOtpStep ? (
                <form onSubmit={handleAdminOtpSubmit} className="space-y-4">
                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#D4E7DC] bg-[#E8F4ED] p-3.5 text-xs text-[#0B5B37]">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                    <div>
                      <p className="font-extrabold">Admin 2-step verification</p>
                      <p className="mt-0.5 text-[#2C5E46]">
                        {adminOtpStep.emailSent
                          ? `Enter the 6-digit backup code emailed to ${adminOtpStep.maskedEmail || 'your admin inbox'} (or your Authenticator app code).`
                          : 'Open Google Authenticator or Authy and enter your 6-digit Phollo Admin code.'}
                      </p>
                    </div>
                  </div>

                  {infoNotice && (
                    <div className="rounded-2xl border border-[#CFE3D6] bg-[#E3F1E8] px-3.5 py-2.5 text-xs font-semibold text-[#0B5B37]">
                      {infoNotice}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="admin-portal-otp"
                      className="mb-1.5 block text-xs font-bold text-[#111614]"
                    >
                      6-digit code
                    </label>
                    <input
                      id="admin-portal-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={adminOtpInput}
                      onChange={(e) =>
                        setAdminOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="000000"
                      className="h-12 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] px-4 text-center font-mono-nums text-lg font-extrabold tracking-[0.35em] text-[#111614] focus:border-[#0B5B37] focus:bg-white focus:outline-none"
                      required
                    />
                  </div>

                  <motion.button
                    type="submit"
                    whileTap={!loading ? { scale: 0.98 } : undefined}
                    disabled={loading || adminOtpInput.length < 6}
                    className="mt-2 flex h-12 w-full items-center justify-center rounded-full bg-[#0B5B37] px-6 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:cursor-not-allowed disabled:bg-[#C6D1CA] cursor-pointer"
                  >
                    {loading ? 'Verifying...' : 'Verify & Open Admin'}
                  </motion.button>

                  <div className="flex flex-col items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sendingBackup}
                      onClick={() => void handleSendBackupEmail()}
                      className="text-xs font-bold text-[#0B5B37] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {sendingBackup
                        ? 'Sending backup code...'
                        : `Lost your phone? Email code to ${adminOtpStep.maskedEmail || 'phollo@phollo.app'}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminOtpStep(null);
                        setAdminOtpInput('');
                        setError('');
                        setInfoNotice('');
                      }}
                      className="text-xs font-bold text-[#525B56] hover:text-[#111614] cursor-pointer"
                    >
                      Back to sign in
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="admin-email"
                      className="mb-1.5 block text-xs font-bold text-[#111614]"
                    >
                      Admin email
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#6B726D]" />
                      <input
                        id="admin-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="phollo@phollo.app"
                        className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] pl-10 pr-4 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none sm:text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-password"
                      className="mb-1.5 block text-xs font-bold text-[#111614]"
                    >
                      Admin password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#6B726D]" />
                      <input
                        id="admin-password"
                        type={passwordVisible ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-[#FAF7F0] pl-10 pr-11 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none sm:text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setPasswordVisible((v) => !v)}
                        aria-label={
                          passwordVisible ? 'Hide password' : 'Show password'
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#6B726D] transition-colors hover:text-[#111614] cursor-pointer"
                      >
                        {passwordVisible ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <motion.button
                    type="submit"
                    whileTap={!loading ? { scale: 0.98 } : undefined}
                    disabled={loading}
                    className="mt-2 flex h-12 w-full items-center justify-center rounded-full bg-[#0B5B37] px-6 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:cursor-not-allowed disabled:bg-[#C6D1CA] cursor-pointer"
                  >
                    {loading ? 'Signing in...' : 'Sign in to Admin Portal'}
                  </motion.button>
                </form>
              )}
            </div>
          </motion.div>
        </main>

        {/* Footer Caption */}
        <footer className="mx-auto w-full max-w-5xl text-center text-[11px] font-medium text-[#7A827D]">
          Phollo Admin Verification &amp; Risk Control Center
        </footer>
      </div>
    </MotionConfig>
  );
}
