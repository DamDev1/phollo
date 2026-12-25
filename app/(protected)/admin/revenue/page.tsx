'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  Download,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import AdminShell from '@/components/admin/AdminShell';
import { Spinner } from '@/components/ui';

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

type PeriodKey = 'ALL' | 'THIS_MONTH' | '30D' | 'TODAY';
type LedgerTab =
  | 'ALL_REVENUE'
  | 'SYNC_AGENTS'
  | 'COMMISSIONS'
  | 'EXPENSES'
  | 'CASHFLOW';
type ExpenseCategory =
  | 'VPS'
  | 'DOMAIN'
  | 'EMAIL'
  | 'MARKETING'
  | 'PAYMENT_FEE'
  | 'LEGAL'
  | 'OTHER';
type ExpenseFrequency = 'ONE_TIME' | 'MONTHLY' | 'YEARLY';

interface RevenueEntry {
  id: string;
  source: 'SYNC_AGENT' | 'SUBSCRIPTION_FEE';
  date: string;
  userName: string;
  userEmail: string;
  leaderName?: string;
  description: string;
  grossAmount: number;
  pholloRevenue: number;
  leaderShare: number;
  status: 'EARNED' | 'REFUNDED';
  reference?: string;
}

interface CashflowEntry {
  id: string;
  kind: 'DEPOSIT' | 'PAYOUT';
  date: string;
  userName: string;
  userEmail: string;
  description: string;
  amount: number;
  status: string;
  reference?: string;
}

interface PlatformExpenseDto {
  id: string;
  title: string;
  category: ExpenseCategory;
  amountUsd: number;
  incurredAt: string;
  frequency: ExpenseFrequency;
  notes: string;
  createdByEmail: string;
  createdAt: string;
}

interface MonthlyPoint {
  monthKey: string;
  label: string;
  agentRevenue: number;
  commissionRevenue: number;
  totalRevenue: number;
  expenses: number;
  netProfit: number;
}

interface RevenueResponse {
  usdToNgnRate: number;
  platformFeePercent: number;
  syncAgentMonthlyPrice: number;
  revenueEntries: RevenueEntry[];
  cashflowEntries: CashflowEntry[];
  expenses: PlatformExpenseDto[];
  monthlySeries: MonthlyPoint[];
  cashflowSummary: {
    totalDeposits: number;
    totalPayoutsPaid: number;
    totalPayoutsPending: number;
    copierWalletLiability: number;
    traderWalletLiability: number;
    monthlyRecurringExpenses: number;
  };
}

const EXPENSE_CATEGORIES: Array<{ value: ExpenseCategory; label: string }> = [
  { value: 'VPS', label: 'VPS / Servers' },
  { value: 'DOMAIN', label: 'Domain & Hosting' },
  { value: 'EMAIL', label: 'Email / SMS' },
  { value: 'MARKETING', label: 'Marketing / Ads' },
  { value: 'PAYMENT_FEE', label: 'Payment Fees' },
  { value: 'LEGAL', label: 'Legal & Compliance' },
  { value: 'OTHER', label: 'Other' },
];

const EXPENSE_FREQUENCIES: Array<{ value: ExpenseFrequency; label: string }> = [
  { value: 'ONE_TIME', label: 'One-time' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'YEARLY', label: 'Yearly' },
];

function formatUsd(value: number, signed = false): string {
  const abs = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return value < 0 ? `-$${abs}` : `+$${abs}`;
  }
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

function formatNgn(usd: number, rate: number): string {
  const ngn = Math.round(usd * rate);
  const abs = Math.abs(ngn).toLocaleString('en-US');
  return ngn < 0 ? `-₦${abs}` : `₦${abs}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function categoryLabel(cat: ExpenseCategory): string {
  return EXPENSE_CATEGORIES.find((c) => c.value === cat)?.label || cat;
}

function matchesPeriod(iso: string, period: PeriodKey, nowMs: number): boolean {
  if (period === 'ALL') return true;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;

  const now = new Date(nowMs);
  if (period === 'TODAY') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return ts >= start;
  }
  if (period === 'THIS_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return ts >= start;
  }
  if (period === '30D') {
    return ts >= nowMs - 30 * 24 * 60 * 60 * 1000;
  }
  return true;
}

function csvEscape(val: string | number | undefined): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function getTodayInputDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function AdminRevenuePage() {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot
  );

  const [data, setData] = useState<RevenueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>('ALL');
  const [activeTab, setActiveTab] = useState<LedgerTab>('ALL_REVENUE');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Add Expense Modal state
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('VPS');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState<string>(() => getTodayInputDate());
  const [expFrequency, setExpFrequency] = useState<ExpenseFrequency>('MONTHLY');
  const [expNotes, setExpNotes] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [expenseFormError, setExpenseFormError] = useState('');
  const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(null);

  const fetchRevenue = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch('/api/admin/revenue', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to load revenue report');
      }
      setData(json as RevenueResponse);
      setNowMs(Date.now());
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load revenue data',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchRevenue(false);
    });
  }, [fetchRevenue]);

  useEffect(() => {
    if (!showExpenseModal) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingExpense) {
        setShowExpenseModal(false);
      }
    };
    const orig = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = orig;
      window.removeEventListener('keydown', handleKey);
    };
  }, [showExpenseModal, savingExpense]);

  const usdToNgnRate = data?.usdToNgnRate ?? 1600;
  const feePercent = data?.platformFeePercent ?? 10;

  // Filtered by selected period
  const periodRevenue = useMemo(
    () =>
      (data?.revenueEntries || []).filter((e) =>
        matchesPeriod(e.date, period, nowMs)
      ),
    [data?.revenueEntries, period, nowMs]
  );

  const periodExpenses = useMemo(
    () =>
      (data?.expenses || []).filter((e) =>
        matchesPeriod(e.incurredAt, period, nowMs)
      ),
    [data?.expenses, period, nowMs]
  );

  const periodCashflow = useMemo(
    () =>
      (data?.cashflowEntries || []).filter((e) =>
        matchesPeriod(e.date, period, nowMs)
      ),
    [data?.cashflowEntries, period, nowMs]
  );

  // KPIs for selected period
  const kpis = useMemo(() => {
    let agentRev = 0;
    let agentCount = 0;
    let commissionRev = 0;
    let commissionCount = 0;
    let grossSubVolume = 0;

    for (const item of periodRevenue) {
      if (item.status === 'REFUNDED') continue;
      if (item.source === 'SYNC_AGENT') {
        agentRev += item.pholloRevenue;
        agentCount += 1;
      } else {
        commissionRev += item.pholloRevenue;
        commissionCount += 1;
        grossSubVolume += item.grossAmount;
      }
    }

    const totalRevenue = agentRev + commissionRev;
    const totalExpenses = periodExpenses.reduce((s, e) => s + e.amountUsd, 0);
    const netProfit = totalRevenue - totalExpenses;
    const marginPercent =
      totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;

    return {
      agentRev,
      agentCount,
      commissionRev,
      commissionCount,
      grossSubVolume,
      totalRevenue,
      totalExpenses,
      netProfit,
      marginPercent,
    };
  }, [periodRevenue, periodExpenses]);

  // Search-filtered rows for active tab
  const q = searchQuery.trim().toLowerCase();

  const visibleRevenueRows = useMemo(() => {
    return periodRevenue.filter((row) => {
      if (activeTab === 'SYNC_AGENTS' && row.source !== 'SYNC_AGENT') return false;
      if (activeTab === 'COMMISSIONS' && row.source !== 'SUBSCRIPTION_FEE') return false;
      if (!q) return true;
      return (
        row.userName.toLowerCase().includes(q) ||
        row.userEmail.toLowerCase().includes(q) ||
        (row.leaderName || '').toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        (row.reference || '').toLowerCase().includes(q)
      );
    });
  }, [periodRevenue, activeTab, q]);

  const visibleExpenseRows = useMemo(() => {
    return periodExpenses.filter((exp) => {
      if (!q) return true;
      return (
        exp.title.toLowerCase().includes(q) ||
        categoryLabel(exp.category).toLowerCase().includes(q) ||
        exp.notes.toLowerCase().includes(q)
      );
    });
  }, [periodExpenses, q]);

  const visibleCashflowRows = useMemo(() => {
    return periodCashflow.filter((row) => {
      if (!q) return true;
      return (
        row.userName.toLowerCase().includes(q) ||
        row.userEmail.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        (row.reference || '').toLowerCase().includes(q)
      );
    });
  }, [periodCashflow, q]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setExpenseFormError('');
    const amt = Number(expAmount);
    if (!expTitle.trim()) {
      setExpenseFormError('Please enter an expense name (e.g. Contabo Windows VPS).');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setExpenseFormError('Please enter a valid USD amount greater than 0.');
      return;
    }

    setSavingExpense(true);
    try {
      const res = await fetch('/api/admin/revenue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: expTitle.trim(),
          category: expCategory,
          amountUsd: amt,
          incurredAt: expDate ? new Date(`${expDate}T12:00:00Z`).toISOString() : undefined,
          frequency: expFrequency,
          notes: expNotes.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Failed to save expense');
      }
      setShowExpenseModal(false);
      setExpTitle('');
      setExpAmount('');
      setExpNotes('');
      setExpDate(getTodayInputDate());
      setFeedback({ type: 'success', text: json.message || 'Expense added.' });
      await fetchRevenue(true);
    } catch (err: unknown) {
      setExpenseFormError(
        err instanceof Error ? err.message : 'Failed to save expense'
      );
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (expense: PlatformExpenseDto) => {
    setDeletingExpenseId(expense.id);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/revenue?id=${encodeURIComponent(expense.id)}`,
        { method: 'DELETE' }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Failed to delete expense');
      }
      setFeedback({
        type: 'success',
        text: json.message || `Removed "${expense.title}".`,
      });
      await fetchRevenue(true);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete expense',
      });
    } finally {
      setDeletingExpenseId(null);
    }
  };

  const handleExportCsv = () => {
    const lines: string[] = [];
    if (activeTab === 'EXPENSES') {
      lines.push('Date,Title,Category,Frequency,Amount_USD,Notes');
      for (const row of visibleExpenseRows) {
        lines.push(
          [
            formatDateTime(row.incurredAt),
            row.title,
            categoryLabel(row.category),
            row.frequency,
            row.amountUsd.toFixed(2),
            row.notes,
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    } else if (activeTab === 'CASHFLOW') {
      lines.push('Date,Type,User,Email,Description,Amount_USD,Status,Reference');
      for (const row of visibleCashflowRows) {
        lines.push(
          [
            formatDateTime(row.date),
            row.kind,
            row.userName,
            row.userEmail,
            row.description,
            row.amount.toFixed(2),
            row.status,
            row.reference || '',
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    } else {
      lines.push(
        'Date,Source,User,Email,Description,Gross_USD,Phollo_Earned_USD,Leader_Share_USD,Status,Reference'
      );
      for (const row of visibleRevenueRows) {
        lines.push(
          [
            formatDateTime(row.date),
            row.source === 'SYNC_AGENT' ? 'Sync Agent' : 'Subscription Cut',
            row.userName,
            row.userEmail,
            row.description,
            row.grossAmount.toFixed(2),
            row.pholloRevenue.toFixed(2),
            row.leaderShare.toFixed(2),
            row.status,
            row.reference || '',
          ]
            .map(csvEscape)
            .join(',')
        );
      }
    }

    const blob = new Blob([lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `phollo-${activeTab.toLowerCase()}-${period.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const monthlySeries = data?.monthlySeries || [];
  const maxChartVal = Math.max(
    1,
    ...monthlySeries.map((m) => Math.max(m.totalRevenue, m.expenses))
  );

  const periodOptions: Array<{ value: PeriodKey; label: string }> = [
    { value: 'ALL', label: 'All time' },
    { value: 'THIS_MONTH', label: 'This month' },
    { value: '30D', label: 'Last 30d' },
    { value: 'TODAY', label: 'Today' },
  ];

  const tabs: Array<{ value: LedgerTab; label: string; count: number }> = [
    { value: 'ALL_REVENUE', label: 'All Revenue', count: periodRevenue.length },
    {
      value: 'SYNC_AGENTS',
      label: 'Sync Agents',
      count: periodRevenue.filter((r) => r.source === 'SYNC_AGENT').length,
    },
    {
      value: 'COMMISSIONS',
      label: 'Subscription Cuts',
      count: periodRevenue.filter((r) => r.source === 'SUBSCRIPTION_FEE').length,
    },
    { value: 'EXPENSES', label: 'Expenses', count: periodExpenses.length },
    {
      value: 'CASHFLOW',
      label: 'Deposits & Payouts',
      count: periodCashflow.length,
    },
  ];

  const parsedModalAmt = Number(expAmount);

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
              <span className="font-bold text-[#111614]">Revenue &amp; Expenses</span>
            </nav>
            <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#111614] sm:text-3xl">
              Platform Revenue &amp; Expenses
            </h1>
            <p className="mt-1 text-xs text-[#5F6862] sm:text-sm">
              Track every dollar Phollo earns from Sync Agents and Leader cuts,
              log operating costs, and monitor net profit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchRevenue(true)}
              disabled={refreshing}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!data}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#DDD7C8] bg-white px-4 text-xs font-bold text-[#111614] transition-colors hover:border-[#0B5B37]/40 hover:text-[#0B5B37] disabled:opacity-50 cursor-pointer"
            >
              <Download className="size-3.5" />
              <span>Export CSV</span>
            </button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                setExpenseFormError('');
                setShowExpenseModal(true);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#F7C948] px-4 text-xs font-extrabold text-[#111614] shadow-xs transition-colors hover:bg-[#EFC03B] cursor-pointer"
            >
              <Plus className="size-3.5" />
              <span>Add expense</span>
            </motion.button>
          </div>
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

        {loading && !data ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-[#E7E1D3] bg-white py-20 text-xs text-[#6B726D]">
            <Spinner size="md" />
            <span>Calculating Phollo revenue &amp; expenses...</span>
          </div>
        ) : (
          <>
            {/* Forest-Green Hero Card: Net Profit + Period Switcher */}
            <section className="relative overflow-hidden rounded-3xl bg-[#0B5B37] p-6 text-white shadow-sm sm:p-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-14 -top-14 size-56 rounded-full bg-white/6"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-16 left-1/3 size-48 rounded-full bg-[#F7C948]/12"
              />

              <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-[11px] font-bold text-[#F7C948]">
                    <TrendingUp className="size-3.5" />
                    <span>Phollo Net Profit (Revenue minus Expenses)</span>
                  </span>

                  <div className="mt-3 flex flex-wrap items-baseline gap-3">
                    <span
                      className={`font-display font-mono-nums text-4xl font-extrabold tracking-tight sm:text-5xl ${
                        kpis.netProfit < 0 ? 'text-[#FCA5A5]' : 'text-white'
                      }`}
                    >
                      {formatUsd(kpis.netProfit)}
                    </span>
                    <span className="font-mono-nums text-sm font-semibold text-white/75">
                      ≈ {formatNgn(kpis.netProfit, usdToNgnRate)}
                    </span>
                  </div>
                </div>

                {/* Period Filter Pills */}
                <div className="inline-flex flex-wrap rounded-full bg-[#08462A] p-1">
                  {periodOptions.map((opt) => {
                    const active = period === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPeriod(opt.value)}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-[#0B5B37] shadow-xs'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Hero Sub-Metrics Strip */}
              <div className="relative mt-6 grid grid-cols-1 gap-3 border-t border-white/12 pt-5 sm:grid-cols-3">
                <div className="rounded-2xl bg-[#08462A] px-4 py-3">
                  <span className="block text-[11px] font-medium text-white/70">
                    Gross Phollo Revenue
                  </span>
                  <span className="mt-0.5 block font-mono-nums text-lg font-extrabold text-white">
                    {formatUsd(kpis.totalRevenue)}
                  </span>
                  <span className="text-[11px] text-white/65">
                    Agents ({formatUsd(kpis.agentRev)}) + Cuts ({formatUsd(kpis.commissionRev)})
                  </span>
                </div>

                <div className="rounded-2xl bg-[#08462A] px-4 py-3">
                  <span className="block text-[11px] font-medium text-white/70">
                    Operating Expenses
                  </span>
                  <span className="mt-0.5 block font-mono-nums text-lg font-extrabold text-[#FDE68A]">
                    -{formatUsd(kpis.totalExpenses)}
                  </span>
                  <span className="text-[11px] text-white/65">
                    {periodExpenses.length} logged{' '}
                    {periodExpenses.length === 1 ? 'expense' : 'expenses'}
                  </span>
                </div>

                <div className="rounded-2xl bg-[#08462A] px-4 py-3">
                  <span className="block text-[11px] font-medium text-white/70">
                    Profit Margin
                  </span>
                  <span className="mt-0.5 block font-mono-nums text-lg font-extrabold text-white">
                    {kpis.totalRevenue > 0 ? `${kpis.marginPercent}%` : '—'}
                  </span>
                  <span className="text-[11px] text-white/65">
                    FX rate: $1 = ₦{usdToNgnRate.toLocaleString('en-US')}
                  </span>
                </div>
              </div>
            </section>

            {/* 4 KPI Breakdown Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#6B726D]">
                    Sync Agent Sales
                  </span>
                  <span className="flex size-8 items-center justify-center rounded-xl bg-[#E8F4ED] text-[#0B5B37]">
                    <Bot className="size-4" />
                  </span>
                </div>
                <p className="mt-2 font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                  {formatUsd(kpis.agentRev)}
                </p>
                <p className="mt-1 text-[11.5px] text-[#6B726D]">
                  <strong className="font-mono-nums text-[#0B5B37]">
                    {kpis.agentCount}
                  </strong>{' '}
                  {kpis.agentCount === 1 ? 'sale/renewal' : 'sales & renewals'} · 100% Phollo
                </p>
              </div>

              <div className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#6B726D]">
                    Subscription Cuts ({feePercent}%)
                  </span>
                  <span className="flex size-8 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#92610B]">
                    <Percent className="size-4" />
                  </span>
                </div>
                <p className="mt-2 font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                  {formatUsd(kpis.commissionRev)}
                </p>
                <p className="mt-1 text-[11.5px] text-[#6B726D]">
                  From{' '}
                  <strong className="font-mono-nums text-[#111614]">
                    {formatUsd(kpis.grossSubVolume)}
                  </strong>{' '}
                  gross ({kpis.commissionCount} subs)
                </p>
              </div>

              <div className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#6B726D]">
                    Operating Expenses
                  </span>
                  <span className="flex size-8 items-center justify-center rounded-xl bg-[#FDF1F1] text-[#C93B2B]">
                    <Receipt className="size-4" />
                  </span>
                </div>
                <p className="mt-2 font-display font-mono-nums text-2xl font-extrabold text-[#C93B2B]">
                  {formatUsd(kpis.totalExpenses)}
                </p>
                <p className="mt-1 text-[11.5px] text-[#6B726D]">
                  Monthly recurring:{' '}
                  <strong className="font-mono-nums text-[#111614]">
                    {formatUsd(data?.cashflowSummary.monthlyRecurringExpenses ?? 0)}/mo
                  </strong>
                </p>
              </div>

              <div className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#6B726D]">
                    User Funds (Not Profit)
                  </span>
                  <span className="flex size-8 items-center justify-center rounded-xl bg-[#FAF7F0] text-[#525B56]">
                    <Wallet className="size-4" />
                  </span>
                </div>
                <p className="mt-2 font-display font-mono-nums text-2xl font-extrabold text-[#111614]">
                  {formatUsd(
                    (data?.cashflowSummary.copierWalletLiability ?? 0) +
                      (data?.cashflowSummary.traderWalletLiability ?? 0)
                  )}
                </p>
                <p className="mt-1 text-[11.5px] text-[#6B726D]">
                  Deposits: {formatUsd(data?.cashflowSummary.totalDeposits ?? 0)} · Paid out:{' '}
                  {formatUsd(data?.cashflowSummary.totalPayoutsPaid ?? 0)}
                </p>
              </div>
            </div>

            {/* 6-Month Revenue vs Expenses Chart */}
            <section className="rounded-3xl border border-[#E7E1D3] bg-white p-5 shadow-xs sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#111614] sm:text-lg">
                    Last 6 Months — Revenue vs Expenses
                  </h2>
                  <p className="text-xs text-[#6B726D]">
                    Compare monthly Phollo income streams against operating costs.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-[#525B56]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-xs bg-[#0B5B37]" />
                    Sync Agents
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-xs bg-[#F7C948]" />
                    Subscription Cuts
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-xs bg-[#C93B2B]" />
                    Expenses
                  </span>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-6 gap-2 sm:gap-4">
                {monthlySeries.map((point) => {
                  const agentH = Math.round((point.agentRevenue / maxChartVal) * 100);
                  const commH = Math.round((point.commissionRevenue / maxChartVal) * 100);
                  const expH = Math.round((point.expenses / maxChartVal) * 100);

                  return (
                    <div
                      key={point.monthKey}
                      className="flex flex-col items-center gap-2"
                    >
                      <div className="flex h-36 w-full items-end justify-center gap-1.5 rounded-2xl bg-[#FAF7F0] px-1.5 pb-2 pt-3 sm:gap-2">
                        {/* Stacked Revenue Bar */}
                        <div
                          title={`Revenue: ${formatUsd(point.totalRevenue)} (Agents ${formatUsd(point.agentRevenue)} + Cuts ${formatUsd(point.commissionRevenue)})`}
                          className="flex h-full w-4 flex-col justify-end overflow-hidden rounded-t-lg bg-[#EAE4D7]/60 sm:w-6"
                        >
                          {point.commissionRevenue > 0 && (
                            <div
                              style={{ height: `${Math.max(4, commH)}%` }}
                              className="w-full bg-[#F7C948] transition-all"
                            />
                          )}
                          {point.agentRevenue > 0 && (
                            <div
                              style={{ height: `${Math.max(4, agentH)}%` }}
                              className="w-full bg-[#0B5B37] transition-all"
                            />
                          )}
                        </div>

                        {/* Expenses Bar */}
                        <div
                          title={`Expenses: ${formatUsd(point.expenses)}`}
                          className="flex h-full w-4 flex-col justify-end overflow-hidden rounded-t-lg bg-[#EAE4D7]/60 sm:w-6"
                        >
                          {point.expenses > 0 && (
                            <div
                              style={{ height: `${Math.max(4, expH)}%` }}
                              className="w-full bg-[#C93B2B] transition-all"
                            />
                          )}
                        </div>
                      </div>

                      <div className="text-center">
                        <span className="block text-[11px] font-bold text-[#111614]">
                          {point.label}
                        </span>
                        <span
                          className={`block font-mono-nums text-[10.5px] font-extrabold ${
                            point.netProfit < 0
                              ? 'text-[#C93B2B]'
                              : point.netProfit > 0
                                ? 'text-[#0B5B37]'
                                : 'text-[#8A928C]'
                          }`}
                        >
                          {point.netProfit === 0
                            ? '$0'
                            : formatUsd(point.netProfit, true)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Filterable Ledger Section */}
            <section className="overflow-hidden rounded-3xl border border-[#E7E1D3] bg-white shadow-xs">
              {/* Tabs + Search */}
              <div className="flex flex-col justify-between gap-3 border-b border-[#F1ECE1] p-4 sm:flex-row sm:items-center sm:p-5">
                <div className="flex flex-wrap gap-1.5">
                  {tabs.map((tab) => {
                    const active = activeTab === tab.value;
                    return (
                      <button
                        key={tab.value}
                        type="button"
                        onClick={() => setActiveTab(tab.value)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0B5B37] text-white'
                            : 'bg-[#FAF7F0] text-[#525B56] hover:bg-[#EFEADE] hover:text-[#111614]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono-nums text-[10px] ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-white text-[#6B726D]'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-[#7A827D]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search user, leader, expense..."
                    className="h-10 w-full rounded-full border border-[#DDD7C8] bg-[#FAF7F0] pl-9 pr-4 text-xs text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* TAB CONTENT: EXPENSES */}
              {activeTab === 'EXPENSES' ? (
                visibleExpenseRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                    <span className="flex size-12 items-center justify-center rounded-2xl bg-[#FAF7F0] text-[#7A827D]">
                      <Receipt className="size-6" />
                    </span>
                    <p className="mt-3 text-sm font-extrabold text-[#111614]">
                      No expenses logged for this period
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-[#6B726D]">
                      Add your Contabo VPS, domain, Resend, or marketing costs
                      to track Phollo&apos;s real net profit automatically.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setExpenseFormError('');
                        setShowExpenseModal(true);
                      }}
                      className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0B5B37] px-5 text-xs font-extrabold text-white hover:bg-[#09472B] cursor-pointer"
                    >
                      <Plus className="size-3.5" />
                      <span>Log first expense</span>
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1ECE1]">
                    {visibleExpenseRows.map((exp) => (
                      <div
                        key={exp.id}
                        className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-[#FDF1F1] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#C93B2B]">
                              {categoryLabel(exp.category)}
                            </span>
                            <span className="rounded-full bg-[#FAF7F0] px-2.5 py-0.5 text-[10.5px] font-bold text-[#6B726D]">
                              {exp.frequency === 'MONTHLY'
                                ? 'Monthly'
                                : exp.frequency === 'YEARLY'
                                  ? 'Yearly'
                                  : 'One-time'}
                            </span>
                            <span className="font-mono-nums text-[11px] text-[#7A827D]">
                              {formatDateTime(exp.incurredAt)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm font-extrabold text-[#111614]">
                            {exp.title}
                          </p>
                          {exp.notes && (
                            <p className="mt-0.5 text-xs text-[#6B726D]">
                              {exp.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-4 sm:justify-end">
                          <div className="text-left sm:text-right">
                            <span className="block font-mono-nums text-base font-extrabold text-[#C93B2B]">
                              -{formatUsd(exp.amountUsd)}
                            </span>
                            <span className="block font-mono-nums text-[11px] text-[#7A827D]">
                              ≈ {formatNgn(exp.amountUsd, usdToNgnRate)}
                            </span>
                          </div>

                          <button
                            type="button"
                            disabled={deletingExpenseId === exp.id}
                            onClick={() => void handleDeleteExpense(exp)}
                            aria-label={`Delete ${exp.title}`}
                            className="flex size-9 items-center justify-center rounded-full border border-[#F5C6C2] bg-[#FDF1F1] text-[#C93B2B] transition-colors hover:bg-[#C93B2B] hover:text-white disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : activeTab === 'CASHFLOW' ? (
                /* TAB CONTENT: DEPOSITS & PAYOUTS */
                visibleCashflowRows.length === 0 ? (
                  <div className="px-6 py-14 text-center text-xs text-[#6B726D]">
                    No wallet deposits or leader payouts recorded in this period.
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1ECE1]">
                    {visibleCashflowRows.map((row) => {
                      const isDeposit = row.kind === 'DEPOSIT';
                      return (
                        <div
                          key={row.id}
                          className="flex flex-col justify-between gap-2 px-5 py-4 sm:flex-row sm:items-center"
                        >
                          <div className="flex min-w-0 items-start gap-3">
                            <span
                              className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${
                                isDeposit
                                  ? 'bg-[#E8F4ED] text-[#0B5B37]'
                                  : 'bg-[#FEF3C7] text-[#92610B]'
                              }`}
                            >
                              {isDeposit ? (
                                <ArrowDownLeft className="size-4" />
                              ) : (
                                <ArrowUpRight className="size-4" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-extrabold text-[#111614]">
                                  {row.userName}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                    isDeposit
                                      ? 'bg-[#E8F4ED] text-[#0B5B37]'
                                      : row.status === 'PAID'
                                        ? 'bg-[#E8F4ED] text-[#0B5B37]'
                                        : row.status === 'PENDING'
                                          ? 'bg-[#FEF3C7] text-[#92610B]'
                                          : 'bg-[#FDF1F1] text-[#C93B2B]'
                                  }`}
                                >
                                  {isDeposit ? 'Deposit' : `Payout · ${row.status}`}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-[#6B726D]">
                                {row.description}
                              </p>
                              <p className="mt-0.5 font-mono-nums text-[11px] text-[#8A928C]">
                                {formatDateTime(row.date)}
                                {row.userEmail ? ` · ${row.userEmail}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="text-left sm:text-right">
                            <span
                              className={`block font-mono-nums text-base font-extrabold ${
                                isDeposit ? 'text-[#0B5B37]' : 'text-[#111614]'
                              }`}
                            >
                              {isDeposit ? '+' : '-'}
                              {formatUsd(row.amount)}
                            </span>
                            <span className="block text-[10.5px] text-[#7A827D]">
                              {isDeposit ? 'User wallet inflow' : 'Leader settlement'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : /* TAB CONTENT: ALL REVENUE / SYNC AGENTS / COMMISSIONS */
              visibleRevenueRows.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                  <span className="flex size-12 items-center justify-center rounded-2xl bg-[#FAF7F0] text-[#7A827D]">
                    <CircleDollarSign className="size-6" />
                  </span>
                  <p className="mt-3 text-sm font-extrabold text-[#111614]">
                    No Phollo revenue recorded yet for this view
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-[#6B726D]">
                    Every time a Copier buys/renews a Sync Agent or subscribes
                    to a Leader, Phollo&apos;s exact share will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#F1ECE1]">
                  {visibleRevenueRows.map((row) => {
                    const isAgent = row.source === 'SYNC_AGENT';
                    const isRefunded = row.status === 'REFUNDED';
                    return (
                      <div
                        key={row.id}
                        className="flex flex-col justify-between gap-2 px-5 py-4 sm:flex-row sm:items-center"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <span
                            className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${
                              isAgent
                                ? 'bg-[#E8F4ED] text-[#0B5B37]'
                                : 'bg-[#FEF3C7] text-[#92610B]'
                            }`}
                          >
                            {isAgent ? (
                              <Bot className="size-4" />
                            ) : (
                              <Percent className="size-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-[#111614]">
                                {row.userName}
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                                  isRefunded
                                    ? 'bg-[#FDF1F1] text-[#C93B2B]'
                                    : isAgent
                                      ? 'bg-[#E8F4ED] text-[#0B5B37]'
                                      : 'bg-[#FEF3C7] text-[#92610B]'
                                }`}
                              >
                                {isRefunded
                                  ? 'Refunded'
                                  : isAgent
                                    ? 'Sync Agent · 100%'
                                    : `Subscription Cut · ${feePercent}%`}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-[#5F6862]">
                              {row.description}
                            </p>
                            <p className="mt-0.5 font-mono-nums text-[11px] text-[#8A928C]">
                              {formatDateTime(row.date)}
                              {row.userEmail ? ` · ${row.userEmail}` : ''}
                              {!isAgent && !isRefunded
                                ? ` · Gross ${formatUsd(row.grossAmount)} (Leader ${formatUsd(row.leaderShare)})`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <div className="text-left sm:text-right">
                          <span
                            className={`block font-mono-nums text-base font-extrabold ${
                              isRefunded
                                ? 'text-[#8A928C] line-through'
                                : 'text-[#0B5B37]'
                            }`}
                          >
                            +{formatUsd(row.pholloRevenue)}
                          </span>
                          <span className="block font-mono-nums text-[11px] text-[#7A827D]">
                            {isRefunded
                              ? 'Reversed'
                              : `≈ ${formatNgn(row.pholloRevenue, usdToNgnRate)}`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* ── MODAL: ADD OPERATING EXPENSE ── */}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {showExpenseModal && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="add-expense-modal-title"
                className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  onClick={() => !savingExpense && setShowExpenseModal(false)}
                  className="fixed inset-0 bg-[#111614]/55 backdrop-blur-xs"
                />

                <motion.div
                  initial={{ opacity: 0, y: 20, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.96 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-[28px] border border-[#E7E1D3] bg-[#FAF7F0] text-[#111614] shadow-2xl"
                >
                  {/* Header */}
                  <div className="relative shrink-0 overflow-hidden bg-[#0B5B37] px-6 pb-5 pt-6 text-white">
                    <button
                      type="button"
                      disabled={savingExpense}
                      onClick={() => setShowExpenseModal(false)}
                      aria-label="Close modal"
                      className="absolute right-4 top-4 flex size-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 cursor-pointer"
                    >
                      <X className="size-4" />
                    </button>

                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F7C948] px-3 py-1 text-[11px] font-extrabold text-[#111614]">
                      <Receipt className="size-3.5" />
                      <span>Operating Cost</span>
                    </span>
                    <h3
                      id="add-expense-modal-title"
                      className="mt-3 font-display text-xl font-extrabold tracking-tight text-white"
                    >
                      Add platform expense
                    </h3>
                    <p className="mt-1 text-xs text-white/80">
                      Deducted from gross revenue to calculate Phollo&apos;s real net profit.
                    </p>
                  </div>

                  {/* Form Body */}
                  <form
                    onSubmit={handleAddExpense}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
                      {expenseFormError && (
                        <div className="flex items-start gap-2 rounded-2xl border border-[#F5C6C2] bg-[#FDF1F1] p-3 font-semibold text-[#C93B2B]">
                          <AlertCircle className="mt-0.5 size-4 shrink-0" />
                          <span>{expenseFormError}</span>
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="expense-title"
                          className="mb-1.5 block font-bold text-[#111614]"
                        >
                          Expense name
                        </label>
                        <input
                          id="expense-title"
                          type="text"
                          required
                          maxLength={140}
                          value={expTitle}
                          onChange={(e) => setExpTitle(e.target.value)}
                          placeholder="e.g. Contabo Windows VPS (Monthly)"
                          className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-white px-4 text-sm text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:outline-none sm:text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block font-bold text-[#111614]">
                          Category
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {EXPENSE_CATEGORIES.map((c) => {
                            const selected = expCategory === c.value;
                            return (
                              <button
                                key={c.value}
                                type="button"
                                onClick={() => setExpCategory(c.value)}
                                className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#0B5B37] text-white'
                                    : 'border border-[#DDD7C8] bg-white text-[#525B56] hover:border-[#0B5B37]/40'
                                }`}
                              >
                                {c.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="expense-amount"
                            className="mb-1.5 block font-bold text-[#111614]"
                          >
                            Amount (USD)
                          </label>
                          <input
                            id="expense-amount"
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={expAmount}
                            onChange={(e) => setExpAmount(e.target.value)}
                            placeholder="25.00"
                            className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-white px-4 font-mono-nums text-sm font-bold text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:outline-none sm:text-xs"
                          />
                          {Number.isFinite(parsedModalAmt) && parsedModalAmt > 0 && (
                            <p className="mt-1 font-mono-nums text-[11px] text-[#6B726D]">
                              ≈ {formatNgn(parsedModalAmt, usdToNgnRate)}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="expense-date"
                            className="mb-1.5 block font-bold text-[#111614]"
                          >
                            Date incurred
                          </label>
                          <input
                            id="expense-date"
                            type="date"
                            required
                            value={expDate}
                            onChange={(e) => setExpDate(e.target.value)}
                            className="h-11 w-full rounded-2xl border border-[#DDD7C8] bg-white px-3.5 font-mono-nums text-sm text-[#111614] focus:border-[#0B5B37] focus:outline-none sm:text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1.5 block font-bold text-[#111614]">
                          Billing frequency
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {EXPENSE_FREQUENCIES.map((f) => {
                            const selected = expFrequency === f.value;
                            return (
                              <button
                                key={f.value}
                                type="button"
                                onClick={() => setExpFrequency(f.value)}
                                className={`h-10 rounded-2xl text-xs font-extrabold transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#0B5B37] text-white'
                                    : 'border border-[#DDD7C8] bg-white text-[#525B56] hover:border-[#0B5B37]/40'
                                }`}
                              >
                                {f.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="expense-notes"
                          className="mb-1.5 flex items-center justify-between font-bold text-[#111614]"
                        >
                          <span>Notes</span>
                          <span className="font-medium text-[#7A827D]">Optional</span>
                        </label>
                        <textarea
                          id="expense-notes"
                          rows={2}
                          maxLength={500}
                          value={expNotes}
                          onChange={(e) => setExpNotes(e.target.value)}
                          placeholder="Invoice #, server spec, or vendor note..."
                          className="w-full rounded-2xl border border-[#DDD7C8] bg-white p-3 text-xs text-[#111614] placeholder:text-[#8A928C] focus:border-[#0B5B37] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col-reverse gap-2.5 border-t border-[#E7E1D3] bg-[#FAF7F0] px-6 py-4 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        disabled={savingExpense}
                        onClick={() => setShowExpenseModal(false)}
                        className="h-11 rounded-full border border-[#DDD7C8] bg-white px-5 text-xs font-bold text-[#111614] hover:bg-[#F4EFE4] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <motion.button
                        type="submit"
                        whileTap={!savingExpense ? { scale: 0.98 } : undefined}
                        disabled={savingExpense}
                        className="h-11 rounded-full bg-[#0B5B37] px-6 text-xs font-extrabold text-white shadow-xs hover:bg-[#09472B] disabled:opacity-60 cursor-pointer"
                      >
                        {savingExpense ? 'Saving...' : 'Save expense'}
                      </motion.button>
                    </div>
                  </form>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </AdminShell>
  );
}
