'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { AlertCircle, ArrowRight, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import AuthForm from './AuthForm';
import AuthHeader from './AuthHeader';
import AuthMarketingPanel from './AuthMarketingPanel';
import RoleSelector, { SelectedAuthRole } from './RoleSelector';

const easeCurve = [0.22, 1, 0.36, 1] as const;
const POST_AUTH_NEXT_KEY = 'phollo_post_auth_next';

function sanitizeNextPath(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}

export default function AuthView({ defaultMode = 'signin' }: { defaultMode?: 'register' | 'signin' }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login, signup, user, isLoading } = useAuth();

  const safeNext = sanitizeNextPath(searchParams.get('next'));
  const [mode, setMode] = useState<'register' | 'signin'>(defaultMode);
  const roleParam = searchParams.get('role')?.toUpperCase();
  const paramRole: SelectedAuthRole = roleParam === 'TRADER' ? 'trader' : 'copier';
  const [roleOverride, setRoleOverride] = useState<SelectedAuthRole | null>(null);
  const role = roleOverride ?? paramRole;
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [adminOtpStep, setAdminOtpStep] = useState<{
    email: string;
    password: string;
    challengeToken: string;
    maskedEmail?: string;
    emailSent?: boolean;
  } | null>(null);
  const [adminOtpInput, setAdminOtpInput] = useState('');
  const [sendingEmailBackup, setSendingEmailBackup] = useState(false);
  const [signupsDisabled, setSignupsDisabled] = useState(false);
  const [invitedSignupOpen, setInvitedSignupOpen] = useState(false);

  const registering = mode === 'register';

  useEffect(() => {
    let active = true;
    fetch('/api/waitlist', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.signupsDisabled === 'boolean') {
          setSignupsDisabled(data.signupsDisabled);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (safeNext) {
      try {
        sessionStorage.setItem(POST_AUTH_NEXT_KEY, safeNext);
      } catch {
        // ignore storage errors
      }
    }
  }, [safeNext]);

  useEffect(() => {
    if (!isLoading && user) {
      if (user.role !== 'ADMIN' && user.emailVerified === false) {
        router.replace(
          safeNext
            ? `/verify-email?next=${encodeURIComponent(safeNext)}`
            : '/verify-email'
        );
      } else {
        const dest =
          user.role === 'ADMIN' ? '/admin' : safeNext || '/dashboard';
        router.replace(dest);
      }
    }
  }, [user, isLoading, router, safeNext]);

  function handleModeChange(nextMode: 'register' | 'signin') {
    setMode(nextMode);
    setAdminOtpStep(null);
    setAdminOtpInput('');
    setStatusMessage('');
    setErrorMessage('');
  }

  async function handleAdminOtpSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminOtpStep) return;
    setErrorMessage('');
    setStatusMessage('');

    const cleanCode = adminOtpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrorMessage('Please enter the 6-digit security code.');
      return;
    }

    setIsSubmitting(true);
    const result = await login(adminOtpStep.email, adminOtpStep.password, {
      twoFactorCode: cleanCode,
      twoFactorChallengeToken: adminOtpStep.challengeToken,
    });
    setIsSubmitting(false);

    if (!result.success) {
      setErrorMessage(result.error || 'Invalid or expired security code.');
      return;
    }

    setAdminOtpStep(null);
    setAdminOtpInput('');
    router.push('/admin');
  }

  async function handleRequestAdminEmailBackup() {
    if (!adminOtpStep || sendingEmailBackup) return;
    setErrorMessage('');
    setStatusMessage('');
    setSendingEmailBackup(true);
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
        setErrorMessage(data.error || 'Could not send backup code by email.');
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
      setStatusMessage(
        data.message || 'A 6-digit backup code has been sent to your admin email.'
      );
    } catch {
      setErrorMessage('Network error while sending backup email code.');
    } finally {
      setSendingEmailBackup(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage('');
    setErrorMessage('');

    const formData = new FormData(event.currentTarget);
    const name = String(formData.get('name') || '').trim();
    const email = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');

    if (!email || !password) {
      setErrorMessage('Please enter your email and password.');
      return;
    }

    setIsSubmitting(true);

    if (registering) {
      const apiRole = role === 'trader' ? 'TRADER' : 'COPIER';
      const result = await signup({
        name: name || email.split('@')[0],
        email,
        role: apiRole,
        password,
      });

      setIsSubmitting(false);

      if (!result.success) {
        setErrorMessage(result.error || 'Failed to create account.');
        return;
      }

      if (result.requiresVerification) {
        router.push(
          safeNext
            ? `/verify-email?next=${encodeURIComponent(safeNext)}`
            : '/verify-email'
        );
        return;
      }

      router.push(safeNext || '/dashboard');
    } else {
      const result = await login(email, password);
      setIsSubmitting(false);

      if (result.requiresTwoFactor && result.twoFactorChallengeToken) {
        setAdminOtpStep({
          email,
          password,
          challengeToken: result.twoFactorChallengeToken,
          maskedEmail: result.maskedEmail,
        });
        setAdminOtpInput('');
        setStatusMessage(
          result.message ||
          'Enter the 6-digit code from your Authenticator app to open Admin.'
        );
        return;
      }

      if (!result.success) {
        setErrorMessage(result.error || 'Invalid email or password.');
        return;
      }

      if (result.requiresVerification) {
        router.push(
          safeNext
            ? `/verify-email?next=${encodeURIComponent(safeNext)}`
            : '/verify-email'
        );
        return;
      }

      router.push(
        result.role === 'ADMIN' ? '/admin' : safeNext || '/dashboard'
      );
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-[#FAF7F0] text-[#111614] antialiased selection:bg-[#FACC15]/40 selection:text-[#111614] lg:flex-row">
        <AuthMarketingPanel />

        <main className="flex min-h-screen w-full min-w-0 flex-1 flex-col justify-between bg-[#FAF7F0] px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(4.5rem+env(safe-area-inset-top))] sm:px-6 lg:w-[54%] lg:px-14 lg:py-8 xl:w-[55%] xl:px-20">
          <AuthHeader />

          <div className="mx-auto my-auto w-full max-w-[430px] py-4">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: easeCurve }}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-6 shadow-[0_18px_50px_-24px_rgba(17,22,20,0.14)] sm:p-8"
            >
              {/* Heading */}
              <div className="mb-6">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FDE68A] px-3 py-0.5 text-[10.5px] font-bold text-[#111614] lg:hidden">
                  Copy trading on MT5
                </span>
                <h2 className="mt-2 text-2xl font-black tracking-tight text-[#111614] lg:mt-0">
                  {registering ? 'Create your account' : 'Welcome back'}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#525B56] sm:text-sm">
                  {registering
                    ? 'Start copying verified leaders or publish your MT5 strategy.'
                    : 'Log in to manage your Sync Agents, trades, and wallet.'}
                </p>
              </div>

              {/* Sliding Pill Mode Switcher */}
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="mb-6 grid grid-cols-2 rounded-full border border-[#E6E2D8] bg-[#FAF7F0] p-1"
              >
                {([
                  { key: 'signin', label: 'Log in' },
                  { key: 'register', label: 'Create Account' },
                ] as const).map((tab) => {
                  const active = mode === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleModeChange(tab.key)}
                      className={`relative h-9 rounded-full text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5B37] cursor-pointer ${active ? 'text-white' : 'text-[#525B56] hover:text-[#111614]'
                        }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="auth-mode-pill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-full bg-[#0B5B37] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <AnimatePresence initial={false} mode="wait">
                {registering && (!signupsDisabled || invitedSignupOpen) && (
                  <motion.div
                    key="role-selector"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, ease: easeCurve }}
                    className="overflow-hidden"
                  >
                    <RoleSelector
                      selectedRole={role}
                      onSelect={(nextRole) => {
                        setRoleOverride(nextRole);
                        setStatusMessage('');
                        setErrorMessage('');
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {errorMessage && (
                  <motion.div
                    key="auth-error"
                    role="alert"
                    initial={{ opacity: 0, y: -6, height: 0 }}
                    animate={{ opacity: 1, y: 0, height: 'auto' }}
                    exit={{ opacity: 0, y: -6, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="mb-4 overflow-hidden"
                  >
                    <div className="flex items-start gap-2 rounded-2xl border border-[#F3C5C5] bg-[#FDF1F1] px-3.5 py-2.5 text-xs font-semibold text-[#991B1B]">
                      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      <span>{errorMessage}</span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {adminOtpStep ? (
                <form onSubmit={handleAdminOtpSubmit} className="space-y-4">
                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#D4E7DC] bg-[#E8F4ED] p-3.5 text-xs text-[#0B5B37]">
                    <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    <div>
                      <p className="font-extrabold">Admin 2-step verification</p>
                      <p className="mt-0.5 text-[#2C5E46]">
                        {adminOtpStep.emailSent
                          ? `Enter the 6-digit backup code emailed to ${adminOtpStep.maskedEmail || 'your admin inbox'} (or your Authenticator app code).`
                          : 'Open Google Authenticator or Authy and enter your 6-digit Phollo Admin code.'}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-otp-code"
                      className="mb-1.5 block text-xs font-bold text-[#111614]"
                    >
                      6-digit code
                    </label>
                    <input
                      id="admin-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={adminOtpInput}
                      onChange={(e) =>
                        setAdminOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="000000"
                      className="h-12 w-full rounded-2xl border border-[#DED8CA] bg-[#FAF7F0] px-4 text-center font-mono-nums text-lg font-extrabold tracking-[0.35em] text-[#111614] outline-none transition-colors focus:border-[#0B5B37] focus:bg-white"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || adminOtpInput.length < 6}
                    className="flex h-12 w-full items-center justify-center rounded-full bg-[#0B5B37] px-5 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? 'Verifying...' : 'Verify & Open Admin'}
                  </button>

                  <div className="flex flex-col items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sendingEmailBackup}
                      onClick={() => void handleRequestAdminEmailBackup()}
                      className="text-xs font-bold text-[#0B5B37] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {sendingEmailBackup
                        ? 'Sending backup code...'
                        : `Lost your phone? Email code to ${adminOtpStep.maskedEmail || 'admin inbox'}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminOtpStep(null);
                        setAdminOtpInput('');
                        setErrorMessage('');
                        setStatusMessage('');
                      }}
                      className="text-xs font-bold text-[#525B56] hover:text-[#111614] cursor-pointer"
                    >
                      Back to sign in
                    </button>
                  </div>
                </form>
              ) : registering && signupsDisabled && !invitedSignupOpen ? (
                <div className="space-y-4 rounded-2xl border border-[#F3D56A] bg-[#FEF9E3] p-5 text-center">
                  <span className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-[#F7C948] text-[#111614]">
                    <Lock className="size-5" />
                  </span>
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#111614]">
                      New signups are currently paused
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#5E521C]">
                      We&apos;re onboarding traders in controlled waves so every
                      Sync Agent runs fast and smoothly. Join the waitlist and
                      we&apos;ll email you as soon as your spot opens.
                    </p>
                  </div>
                  <Link
                    href={`/waitlist?role=${role === 'trader' ? 'TRADER' : 'COPIER'}`}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#0B5B37] px-5 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B]"
                  >
                    <span>Join the Waitlist</span>
                    <ArrowRight className="size-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setInvitedSignupOpen(true);
                      setErrorMessage('');
                    }}
                    className="text-xs font-bold text-[#0B5B37] underline underline-offset-2 cursor-pointer"
                  >
                    Received a waitlist invite email? Sign up here
                  </button>
                </div>
              ) : (
                <AuthForm
                  key={mode}
                  mode={mode}
                  role={role}
                  passwordVisible={passwordVisible}
                  isSubmitting={isSubmitting}
                  onPasswordVisibilityChange={() =>
                    setPasswordVisible((visible) => !visible)
                  }
                  onForgotPassword={() => router.push('/forgot-password')}
                  onSubmit={handleSubmit}
                />
              )}

              {statusMessage && (
                <p
                  role="status"
                  aria-live="polite"
                  className="mt-4 rounded-2xl border border-[#CFE3D6] bg-[#E3F1E8] px-3.5 py-2.5 text-xs font-semibold text-[#0B5B37]"
                >
                  {statusMessage}
                </p>
              )}

              <div className="mt-5 text-center">
                <p className="text-xs text-[#525B56] sm:text-sm">
                  {registering
                    ? 'Already have an account?'
                    : "Don't have an account?"}
                  <button
                    type="button"
                    onClick={() =>
                      handleModeChange(registering ? 'signin' : 'register')
                    }
                    className="ml-1.5 font-bold text-[#0B5B37] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5B37] cursor-pointer"
                  >
                    {registering ? 'Log in' : 'Create account'}
                  </button>
                </p>
              </div>
            </motion.div>

            <p className="mx-auto mt-5 max-w-xs text-center text-[11px] leading-relaxed text-[#78807B] lg:max-w-sm">
              By continuing, you agree to Phollo&apos;s{' '}
              <Link
                href="/terms"
                className="font-medium underline hover:text-[#111614]"
              >
                Terms &amp; Conditions
              </Link>
              ,{' '}
              <Link
                href="/privacy"
                className="font-medium underline hover:text-[#111614]"
              >
                Privacy Policy
              </Link>
              , and{' '}
              <Link
                href="/risk-warning"
                className="font-medium underline hover:text-[#111614]"
              >
                Risk Warning
              </Link>
              .
            </p>
          </div>

          <div className="hidden lg:block" />
        </main>
      </div>
    </MotionConfig>
  );
}
