import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { withAudit } from '@/lib/audit';
import connectToDatabase from '@/lib/mongodb';
import { verifyToken } from '@/lib/auth';
import User from '@/models/User';
import Subscription from '@/models/Subscription';
import WalletTransaction from '@/models/WalletTransaction';
import PayoutRequest from '@/models/PayoutRequest';
import PlatformExpense, {
  ExpenseCategory,
  ExpenseFrequency,
} from '@/models/PlatformExpense';
import { getPlatformSettings } from '@/models/PlatformSettings';

function requireAdmin(req: NextRequest) {
  const cookieToken = req.cookies.get('token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const token = cookieToken || bearerToken;
  if (!token) return null;
  const user = verifyToken(token);
  if (!user || user.role !== 'ADMIN') return null;
  return user;
}

const VALID_CATEGORIES: ExpenseCategory[] = [
  'VPS',
  'DOMAIN',
  'EMAIL',
  'MARKETING',
  'PAYMENT_FEE',
  'LEGAL',
  'OTHER',
];

const VALID_FREQUENCIES: ExpenseFrequency[] = ['ONE_TIME', 'MONTHLY', 'YEARLY'];

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function getMonthKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

async function handleGET(req: NextRequest) {
  try {
    const admin = requireAdmin(req);
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 403 });
    }

    await connectToDatabase();

    const [
      settings,
      users,
      agentTxList,
      depositTxList,
      subscriptions,
      payouts,
      expenses,
    ] = await Promise.all([
      getPlatformSettings(),
      User.find({}).select('name email role walletBalance escrowBalance').lean(),
      WalletTransaction.find({ type: 'AGENT_PURCHASE', status: 'COMPLETED' })
        .sort({ createdAt: -1 })
        .lean(),
      WalletTransaction.find({ type: 'DEPOSIT', status: 'COMPLETED' })
        .sort({ createdAt: -1 })
        .lean(),
      Subscription.find({}).sort({ createdAt: -1 }).lean(),
      PayoutRequest.find({}).sort({ createdAt: -1 }).lean(),
      PlatformExpense.find({}).sort({ incurredAt: -1, createdAt: -1 }).lean(),
    ]);

    const userMap = new Map<string, { name: string; email: string; role: string }>();
    let copierWalletLiability = 0;
    let traderWalletLiability = 0;

    for (const u of users) {
      const uid = String(u._id);
      userMap.set(uid, {
        name: u.name || 'User',
        email: u.email || '',
        role: u.role || 'COPIER',
      });
      if (u.role === 'COPIER') {
        copierWalletLiability += Number(u.walletBalance || 0);
      } else if (u.role === 'TRADER') {
        traderWalletLiability += Number(u.walletBalance || 0) + Number(u.escrowBalance || 0);
      }
    }

    // 1. Build unified Revenue Entries (STRICTLY money Phollo earned)
    interface RevenueEntryDto {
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

    const revenueEntries: RevenueEntryDto[] = [];

    for (const tx of agentTxList) {
      const u = userMap.get(String(tx.userId));
      const amt = Math.abs(Number(tx.amount || 0));
      revenueEntries.push({
        id: `agent_${String(tx._id)}`,
        source: 'SYNC_AGENT',
        date: new Date(tx.createdAt).toISOString(),
        userName: u?.name || 'Copy Trader',
        userEmail: u?.email || '',
        description: tx.description || 'Sync Agent purchase / renewal',
        grossAmount: round2(amt),
        pholloRevenue: round2(amt),
        leaderShare: 0,
        status: 'EARNED',
        reference: tx.reference || undefined,
      });
    }

    for (const sub of subscriptions) {
      const u = userMap.get(String(sub.copierUserId));
      const isRefunded = sub.status === 'REFUNDED';
      const gross = Number(sub.monthlyPrice || 0);
      const fee = Number(sub.platformFee || 0);
      const leaderCut = Number(sub.traderPayout || Math.max(0, gross - fee));
      revenueEntries.push({
        id: `sub_${String(sub._id)}`,
        source: 'SUBSCRIPTION_FEE',
        date: new Date(sub.startDate || sub.createdAt).toISOString(),
        userName: u?.name || sub.copierEmail?.split('@')[0] || 'Copy Trader',
        userEmail: u?.email || sub.copierEmail || '',
        leaderName: sub.traderName,
        description: `Copied ${sub.traderName} — ${sub.strategyTitle}`,
        grossAmount: round2(gross),
        pholloRevenue: isRefunded ? 0 : round2(fee),
        leaderShare: isRefunded ? 0 : round2(leaderCut),
        status: isRefunded ? 'REFUNDED' : 'EARNED',
        reference: sub.flutterwaveRef || undefined,
      });
    }

    revenueEntries.sort(
      (a, b) => Date.parse(b.date) - Date.parse(a.date)
    );

    // 2. Build Cashflow Entries (Deposits + Leader Payouts — kept separate from Phollo profit)
    interface CashflowEntryDto {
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

    const cashflowEntries: CashflowEntryDto[] = [];

    for (const dep of depositTxList) {
      const u = userMap.get(String(dep.userId));
      cashflowEntries.push({
        id: `dep_${String(dep._id)}`,
        kind: 'DEPOSIT',
        date: new Date(dep.createdAt).toISOString(),
        userName: u?.name || 'Copy Trader',
        userEmail: u?.email || '',
        description: dep.description || 'Wallet deposit',
        amount: round2(Math.abs(Number(dep.amount || 0))),
        status: dep.status,
        reference: dep.reference || undefined,
      });
    }

    for (const p of payouts) {
      cashflowEntries.push({
        id: `pay_${String(p._id)}`,
        kind: 'PAYOUT',
        date: new Date(p.processedAt || p.createdAt).toISOString(),
        userName: p.traderName,
        userEmail: p.traderEmail,
        description: `Leader payout · ${p.bankName} (${p.accountNumber})`,
        amount: round2(Number(p.amount || 0)),
        status: p.status,
        reference: p.adminNote || undefined,
      });
    }

    cashflowEntries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

    // 3. Format Expenses
    const formattedExpenses = expenses.map((e) => ({
      id: String(e._id),
      title: e.title,
      category: e.category,
      amountUsd: round2(Number(e.amountUsd || 0)),
      incurredAt: new Date(e.incurredAt).toISOString(),
      frequency: e.frequency || 'ONE_TIME',
      notes: e.notes || '',
      createdByEmail: e.createdByEmail || '',
      createdAt: new Date(e.createdAt).toISOString(),
    }));

    // 4. Compute Last 6 Months Chart Series
    const now = new Date();
    const monthsMap = new Map<
      string,
      {
        monthKey: string;
        label: string;
        agentRevenue: number;
        commissionRevenue: number;
        totalRevenue: number;
        expenses: number;
        netProfit: number;
      }
    >();

    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = getMonthKey(d);
      const label = d.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      });
      monthsMap.set(key, {
        monthKey: key,
        label,
        agentRevenue: 0,
        commissionRevenue: 0,
        totalRevenue: 0,
        expenses: 0,
        netProfit: 0,
      });
    }

    for (const entry of revenueEntries) {
      if (entry.status === 'REFUNDED') continue;
      const key = getMonthKey(new Date(entry.date));
      const bucket = monthsMap.get(key);
      if (!bucket) continue;
      if (entry.source === 'SYNC_AGENT') {
        bucket.agentRevenue = round2(bucket.agentRevenue + entry.pholloRevenue);
      } else {
        bucket.commissionRevenue = round2(
          bucket.commissionRevenue + entry.pholloRevenue
        );
      }
      bucket.totalRevenue = round2(bucket.agentRevenue + bucket.commissionRevenue);
    }

    for (const exp of formattedExpenses) {
      const key = getMonthKey(new Date(exp.incurredAt));
      const bucket = monthsMap.get(key);
      if (!bucket) continue;
      bucket.expenses = round2(bucket.expenses + exp.amountUsd);
    }

    const monthlySeries = Array.from(monthsMap.values()).map((b) => ({
      ...b,
      netProfit: round2(b.totalRevenue - b.expenses),
    }));

    // 5. Cashflow totals
    const totalDeposits = round2(
      depositTxList.reduce((sum, d) => sum + Math.abs(Number(d.amount || 0)), 0)
    );
    const totalPayoutsPaid = round2(
      payouts
        .filter((p) => p.status === 'PAID')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );
    const totalPayoutsPending = round2(
      payouts
        .filter((p) => p.status === 'PENDING')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );
    const monthlyRecurringExpenses = round2(
      formattedExpenses
        .filter((e) => e.frequency === 'MONTHLY')
        .reduce((sum, e) => sum + e.amountUsd, 0)
    );

    return NextResponse.json({
      success: true,
      usdToNgnRate: settings.usdToNgnRate ?? 1600,
      platformFeePercent: settings.platformFeePercent ?? 10,
      syncAgentMonthlyPrice: settings.syncAgentMonthlyPrice ?? 10,
      revenueEntries,
      cashflowEntries,
      expenses: formattedExpenses,
      monthlySeries,
      cashflowSummary: {
        totalDeposits,
        totalPayoutsPaid,
        totalPayoutsPending,
        copierWalletLiability: round2(copierWalletLiability),
        traderWalletLiability: round2(traderWalletLiability),
        monthlyRecurringExpenses,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to load revenue report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const admin = requireAdmin(req);
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 403 });
    }

    await connectToDatabase();

    const body = await req.json();
    const title = String(body.title ?? '').trim().slice(0, 140);
    const amountUsd = Number(body.amountUsd);
    const rawCat = String(body.category ?? 'VPS').toUpperCase() as ExpenseCategory;
    const category: ExpenseCategory = VALID_CATEGORIES.includes(rawCat)
      ? rawCat
      : 'OTHER';
    const rawFreq = String(body.frequency ?? 'ONE_TIME').toUpperCase() as ExpenseFrequency;
    const frequency: ExpenseFrequency = VALID_FREQUENCIES.includes(rawFreq)
      ? rawFreq
      : 'ONE_TIME';
    const notes = String(body.notes ?? '').trim().slice(0, 500);
    const incurredRaw = body.incurredAt ? new Date(body.incurredAt) : new Date();
    const incurredAt = Number.isNaN(incurredRaw.getTime()) ? new Date() : incurredRaw;

    if (!title) {
      return NextResponse.json(
        { error: 'Please enter an expense title (e.g. Contabo VPS).' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 1_000_000) {
      return NextResponse.json(
        { error: 'Please enter a valid USD expense amount greater than 0.' },
        { status: 400 }
      );
    }

    const created = await PlatformExpense.create({
      title,
      category,
      amountUsd: round2(amountUsd),
      incurredAt,
      frequency,
      notes: notes || undefined,
      createdByEmail: admin.email,
    });

    return NextResponse.json(
      {
        success: true,
        message: `Logged expense "${created.title}" ($${created.amountUsd.toFixed(2)}).`,
        expense: {
          id: String(created._id),
          title: created.title,
          category: created.category,
          amountUsd: created.amountUsd,
          incurredAt: created.incurredAt.toISOString(),
          frequency: created.frequency,
          notes: created.notes || '',
          createdByEmail: created.createdByEmail || '',
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to log expense';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function handleDELETE(req: NextRequest) {
  try {
    const admin = requireAdmin(req);
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get('id') || '';
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid expense ID' }, { status: 400 });
    }

    await connectToDatabase();
    const deleted = await PlatformExpense.findByIdAndDelete(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: `Removed expense "${deleted.title}".`,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to delete expense';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = withAudit(handleGET);
export const POST = withAudit(handlePOST);
export const DELETE = withAudit(handleDELETE);
