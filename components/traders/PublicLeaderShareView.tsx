'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MotionConfig, motion } from 'framer-motion';
import {
  ArrowRight,
  BadgeCheck,
  Lock,
  Share2,
  ShieldCheck,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useTrading } from '@/context/TradingContext';
import LandingBrand from '@/components/landing/LandingBrand';
import SubscribeDrawer from '@/components/dashboard/SubscribeDrawer';
import { ShareStrategyLinkModal } from '@/components/traders/ShareStrategyLinkModal';
import {
  formatRelativeTime,
  formatTradingSince,
  getGrowthSeries,
  getMonthlyReturns,
  getPairBreakdown,
  getRiskBreakdown,
  getRiskMeta,
  getTraderInitials,
  ProfileTimeframe,
} from '@/components/traders/leaderAnalytics';
import {
  DesktopGrowthCard,
  MobileGrowthHeroCard,
  MonthlyReturnCard,
  PairsTradedCard,
  RiskProfileCard,
} from '@/components/traders/LeaderCharts';
import { ClosedTrade, TraderStrategy } from '@/types';

interface PublicLeaderShareViewProps {
  trader: TraderStrategy | null;
}

function formatSignedTradeMoney(profit: number): string {
  const abs = Math.abs(profit).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return profit < 0 ? `-$${abs}` : `+$${abs}`;
}

export default function PublicLeaderShareView({
  trader,
}: PublicLeaderShareViewProps) {
  const router = useRouter();
  const { user } = useAuth();
  const { subscriptions } = useTrading();

  const [timeframe, setTimeframe] = useState<ProfileTimeframe>('1M');
  const [isSubscribeOpen, setIsSubscribeOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [nowMs] = useState<number>(() => Date.now());

  const growthSeries = useMemo(
    () => (trader ? getGrowthSeries(trader, timeframe, nowMs) : null),
    [trader, timeframe, nowMs]
  );
  const monthlyReturns = useMemo(
    () => (trader ? getMonthlyReturns(trader) : null),
    [trader]
  );
  const pairBreakdown = useMemo(
    () => (trader ? getPairBreakdown(trader) : null),
    [trader]
  );
  const riskBreakdown = useMemo(
    () => (trader ? getRiskBreakdown(trader, nowMs) : null),
    [trader, nowMs]
  );

  // Unverified or non-existent strategy — never expose unapproved profiles publicly
  if (!trader || trader.verifiedStatus !== 'VERIFIED' || !growthSeries || !monthlyReturns || !pairBreakdown || !riskBreakdown) {
    return (
      <div className="min-h-screen bg-[#FAF7F0] text-[#111614]">
        <header className="border-b border-[#EAE4D7] bg-[#FAF7F0]/95">
          <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
            <LandingBrand />
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="inline-flex h-10 items-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] hover:border-[#0B5B37]/40"
              >
                Log in
              </Link>
              <Link
                href="/signup?role=copier"
                className="inline-flex h-10 items-center rounded-full bg-[#0B5B37] px-4 text-xs font-extrabold text-white hover:bg-[#09472B]"
              >
                Get started
              </Link>
            </div>
          </div>
        </header>

        <main className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center">
          <div className="w-full rounded-3xl border border-[#E7E1D3] bg-white p-8 shadow-xs">
            <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#FAF7F0] text-[#7A827D]">
              <Lock className="size-6" />
            </span>
            <h1 className="mt-4 font-display text-xl font-extrabold text-[#111614]">
              Strategy not available
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5F6862]">
              This strategy link is either inactive or not yet verified by Phollo.
              Only verified real traders can be copied publicly.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Link
                href={user ? '/browse-traders' : '/signup?role=copier'}
                className="inline-flex h-11 items-center justify-center rounded-full bg-[#0B5B37] px-6 text-xs font-extrabold text-white hover:bg-[#09472B]"
              >
                {user ? 'Browse verified leaders' : 'Explore Phollo'}
              </Link>
              <Link
                href="/"
                className="inline-flex h-11 items-center justify-center rounded-full border border-[#DDD7C8] bg-white px-5 text-xs font-bold text-[#111614] hover:bg-[#FAF7F0]"
              >
                Go home
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const isCopier = user?.role === 'COPIER';
  const isOwnerLeader = Boolean(
    user && user.role === 'TRADER' && String(user.id) === String(trader.userId)
  );
  const isOtherLeader = Boolean(user && user.role === 'TRADER' && !isOwnerLeader);
  const isAlreadyCopying = Boolean(
    isCopier &&
      subscriptions.some(
        (s) => s.strategyId === trader.id && s.status === 'ACTIVE'
      )
  );

  const nextTarget = `/dashboard/traders/${trader.id}?copy=1`;
  const signupCopyHref = `/signup?role=copier&next=${encodeURIComponent(nextTarget)}`;
  const loginCopyHref = `/login?next=${encodeURIComponent(nextTarget)}`;

  const risk = getRiskMeta(trader.drawdownPercent || 0);
  const initials = getTraderInitials(trader.traderName);
  const returnPositive = (trader.gainPercent || 0) >= 0;
  const tradesList: ClosedTrade[] = trader.recentTrades || [];
  const lastTrade = trader.lastTrade || (tradesList.length > 0 ? tradesList[0] : null);
  const reviewsList = trader.reviews || [];
  const avgRating =
    reviewsList.length > 0
      ? (reviewsList.reduce((acc, r) => acc + r.rating, 0) / reviewsList.length).toFixed(1)
      : null;

  const handlePrimaryAction = () => {
    if (isOwnerLeader) {
      setIsShareOpen(true);
      return;
    }
    if (isCopier) {
      if (isAlreadyCopying) {
        router.push(`/dashboard/traders/${trader.id}`);
      } else {
        setIsSubscribeOpen(true);
      }
      return;
    }
    if (!user) {
      router.push(signupCopyHref);
      return;
    }
    router.push(`/dashboard/traders/${trader.id}`);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#FAF7F0] text-[#111614] antialiased selection:bg-[#FACC15]/40 selection:text-[#111614]">
        {/* Public Top Header */}
        <header className="sticky top-0 z-40 border-b border-[#EAE4D7] bg-[#FAF7F0]/95 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <LandingBrand />

            <div className="flex items-center gap-2">
              {user ? (
                <Link
                  href={user.role === 'ADMIN' ? '/admin' : '/dashboard'}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0B5B37] px-4 text-xs font-extrabold text-white shadow-xs hover:bg-[#09472B]"
                >
                  <span>Open Dashboard</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              ) : (
                <>
                  <Link
                    href={loginCopyHref}
                    className="inline-flex h-10 items-center rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37]"
                  >
                    Log in
                  </Link>
                  <Link
                    href={signupCopyHref}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0B5B37] px-4 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B]"
                  >
                    <span>Copy {trader.traderName.split(' ')[0]}</span>
                    <ArrowRight className="size-3.5" />
                  </Link>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-6 sm:px-6 lg:px-8 md:pb-16">
          {/* Shared Verified Banner */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#D8E9DF] bg-[#E8F4ED] px-4 py-2.5 text-xs text-[#0B5B37]">
            <span className="inline-flex items-center gap-2 font-bold">
              <ShieldCheck className="size-4 shrink-0" />
              <span>
                Live verified MT5 performance on Phollo · Your trading funds
                stay with your own broker.
              </span>
            </span>
            <span className="font-mono-nums text-[11px] font-extrabold">
              phollo / traders / {trader.handle || trader.id}
            </span>
          </div>

          {/* ── HERO SECTION ── */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            <section className="flex flex-col justify-between rounded-3xl border border-[#E7E1D3] bg-white p-6 shadow-xs md:col-span-8">
              <div className="flex items-start gap-4">
                <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-[#F7C948] text-xl font-extrabold text-[#111614] shadow-xs">
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="truncate font-display text-2xl font-extrabold tracking-tight text-[#111614] sm:text-3xl">
                      {trader.traderName}
                    </h1>
                    <BadgeCheck className="size-5 shrink-0 fill-[#0B5B37] text-white" />
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${risk.badgeClass}`}
                    >
                      {risk.label}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-[#111614]">
                    {trader.strategyTitle}
                  </p>
                  {trader.description && (
                    <p className="mt-1 text-xs leading-relaxed text-[#5F6862]">
                      {trader.description}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#7A827D]">
                    <span>{formatTradingSince(trader.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Last trade{' '}
                      {lastTrade
                        ? formatRelativeTime(lastTrade.closeTime, nowMs)
                        : 'pending'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{trader.mt5Server}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Right Subscribe CTA Card */}
            <aside className="flex flex-col justify-between rounded-3xl border-[1.5px] border-[#0B5B37] bg-white p-6 shadow-xs md:col-span-4">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-bold text-[#6B726D]">
                    Monthly copy fee
                  </span>
                  <span className="font-display font-mono-nums text-3xl font-extrabold text-[#111614]">
                    ${Number(trader.monthlyPrice || 0).toFixed(0)}
                    <span className="text-xs font-semibold text-[#6B726D]">
                      /mo
                    </span>
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#5F6862]">
                  Automated 24/7 trade copying on your own MT5 with your lot
                  size and equity stop limits.
                </p>
              </div>

              <div className="mt-5 space-y-2.5">
                {isOtherLeader ? (
                  <p className="rounded-2xl bg-[#FAF7F0] p-3 text-center text-xs font-semibold text-[#5F6862]">
                    Signed in as a Leader. Use a Copy Trader account to follow
                    other Leaders.
                  </p>
                ) : (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    onClick={handlePrimaryAction}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0B5B37] px-5 text-sm font-extrabold text-white shadow-xs transition-colors hover:bg-[#09472B] cursor-pointer"
                  >
                    {isOwnerLeader ? (
                      <>
                        <Share2 className="size-4" />
                        <span>Share my strategy link</span>
                      </>
                    ) : isAlreadyCopying ? (
                      <span>Manage active copy →</span>
                    ) : (
                      <>
                        <span>Copy {trader.traderName}</span>
                        <ArrowRight className="size-4" />
                      </>
                    )}
                  </motion.button>
                )}

                {!user && (
                  <p className="text-center text-xs text-[#6B726D]">
                    Already have Phollo?{' '}
                    <Link
                      href={loginCopyHref}
                      className="font-bold text-[#0B5B37] hover:underline"
                    >
                      Log in to subscribe
                    </Link>
                  </p>
                )}
              </div>
            </aside>
          </div>

          {/* ── 5 METRIC KPI TILES ── */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            <div className="rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
              <span className="block text-[11px] font-semibold text-[#6B726D]">
                Return, 30 days
              </span>
              <span
                className={`mt-1.5 inline-flex items-center gap-1 font-display font-mono-nums text-2xl font-extrabold ${
                  returnPositive ? 'text-[#0B5B37]' : 'text-[#C93B2B]'
                }`}
              >
                {returnPositive ? (
                  <TrendingUp className="size-4" />
                ) : (
                  <TrendingDown className="size-4" />
                )}
                {returnPositive ? '+' : ''}
                {(trader.gainPercent || 0).toFixed(1)}%
              </span>
            </div>

            <div className="rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
              <span className="block text-[11px] font-semibold text-[#6B726D]">
                Drawdown
              </span>
              <span className="mt-1.5 block font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                {(trader.drawdownPercent || 0).toFixed(1)}%
              </span>
            </div>

            <div className="rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
              <span className="block text-[11px] font-semibold text-[#6B726D]">
                Win rate
              </span>
              <span className="mt-1.5 block font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                {Math.round(trader.winRatePercent || 0)}%
              </span>
            </div>

            <div className="rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs">
              <span className="block text-[11px] font-semibold text-[#6B726D]">
                Trades / week
              </span>
              <span className="mt-1.5 block font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                {riskBreakdown.tradesPerWeek}
              </span>
            </div>

            <div className="col-span-2 rounded-2xl border border-[#E7E1D3] bg-white p-4 shadow-xs sm:col-span-1">
              <span className="block text-[11px] font-semibold text-[#6B726D]">
                People copying
              </span>
              <span className="mt-1.5 block font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                {trader.subscribersCount || 0}
              </span>
            </div>
          </div>

          {/* ── GROWTH CHART (Mobile Hero vs Desktop Full Chart) ── */}
          <div className="mt-5 md:hidden">
            <MobileGrowthHeroCard
              series={growthSeries}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
            />
          </div>
          <div className="mt-5 hidden md:block">
            <DesktopGrowthCard
              series={growthSeries}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
            />
          </div>

          {/* ── MONTHLY RETURNS + RISK PROFILE ── */}
          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
            <MonthlyReturnCard data={monthlyReturns} />
            <RiskProfileCard
              risk={riskBreakdown}
              totalTrades={trader.totalTrades ?? tradesList.length}
            />
          </div>

          {/* ── PAIRS TRADED + LATEST CLOSED TRADES ── */}
          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
            <PairsTradedCard data={pairBreakdown} />

            <section className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs sm:p-6">
              <h2 className="font-display text-base font-extrabold text-[#111614] sm:text-lg">
                Latest closed trades
              </h2>
              <p className="mt-0.5 text-xs text-[#6B726D]">
                Live trades verified straight from MT5
              </p>

              {tradesList.length === 0 ? (
                <p className="mt-6 py-6 text-center text-xs text-[#7A827D]">
                  Recent closed trades will stream here as the Leader trades.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-[#F1ECE1]">
                  {tradesList.slice(0, 5).map((t, i) => {
                    const pos = (t.profit || 0) >= 0;
                    return (
                      <div
                        key={`${t.symbol}-${t.closeTime}-${i}`}
                        className="flex items-center justify-between gap-3 py-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono-nums text-xs font-extrabold text-[#111614]">
                            {t.type} {t.symbol} · {Number(t.lots || 0).toFixed(2)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#7A827D]">
                            {formatRelativeTime(t.closeTime, nowMs)}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono-nums text-xs font-extrabold ${
                            pos ? 'text-[#0B5B37]' : 'text-[#C93B2B]'
                          }`}
                        >
                          {formatSignedTradeMoney(t.profit || 0)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* ── COPIER REVIEWS ── */}
          {reviewsList.length > 0 && (
            <section className="mt-5 rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#111614] sm:text-lg">
                    Copier reviews
                  </h2>
                  <p className="text-xs text-[#6B726D]">
                    {avgRating && (
                      <span className="inline-flex items-center gap-1 font-mono-nums font-bold text-[#111614]">
                        <Star className="size-3.5 fill-[#F7C948] text-[#F7C948]" />
                        {avgRating}
                      </span>
                    )}{' '}
                    · {reviewsList.length}{' '}
                    {reviewsList.length === 1 ? 'review' : 'reviews'}
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {reviewsList.slice(0, 4).map((rev, idx) => (
                  <div
                    key={rev.id || idx}
                    className="rounded-2xl border border-[#EFECE4] bg-[#FAF7F0] p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#111614]">
                        {rev.author}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-mono-nums font-bold text-[#92610B]">
                        <Star className="size-3 fill-[#F7C948] text-[#F7C948]" />
                        {rev.rating}.0
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-[#4F5852]">
                      {rev.comment}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Bottom Disclaimer */}
          <p className="mt-8 text-center text-[11px] text-[#7A827D]">
            Past results do not promise future results. Trading forex carries
            risk and you can lose some or all of your money.
          </p>
        </main>

        {/* Mobile Sticky Copy Bar */}
        {!isOtherLeader && (
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#EAE4D7] bg-[#FAF7F0] px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-3 md:hidden">
            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              onClick={handlePrimaryAction}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0B5B37] text-sm font-extrabold text-white shadow-sm"
            >
              {isOwnerLeader ? (
                <>
                  <Share2 className="size-4" />
                  <span>Share my strategy link</span>
                </>
              ) : isAlreadyCopying ? (
                <span>Manage active copy →</span>
              ) : (
                <span>
                  Copy {trader.traderName} · ${Number(trader.monthlyPrice || 0).toFixed(0)}/mo
                </span>
              )}
            </motion.button>
            <p className="mt-1.5 text-center text-[11px] text-[#6B726D]">
              Your trading money stays with your broker · Trading has risk
            </p>
          </div>
        )}

        {/* Subscribe Drawer (when logged in as Copy Trader) */}
        {isCopier && (
          <SubscribeDrawer
            strategy={trader}
            isOpen={isSubscribeOpen}
            onClose={() => setIsSubscribeOpen(false)}
            onSuccess={() => router.push('/my-mt5-accounts')}
          />
        )}

        {/* Share Strategy Link Modal (when owning verified Leader) */}
        {isOwnerLeader && (
          <ShareStrategyLinkModal
            isOpen={isShareOpen}
            onClose={() => setIsShareOpen(false)}
            traderName={trader.traderName}
            strategyTitle={trader.strategyTitle}
            handle={trader.handle || trader.id}
            gainPercent={trader.gainPercent}
            monthlyPrice={trader.monthlyPrice}
          />
        )}
      </div>
    </MotionConfig>
  );
}
