import { withAudit } from '@/lib/audit';
import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectToDatabase from '@/lib/mongodb';
import Subscription, { ISubscription } from '@/models/Subscription';
import Strategy from '@/models/Strategy';
import CopierAccount from '@/models/CopierAccount';
import TradeLog from '@/models/TradeLog';
import { getActiveSyncAgentCount } from '@/models/SyncAgent';
import { getPlatformSettings } from '@/models/PlatformSettings';
import { verifyToken } from '@/lib/auth';
import { decryptPassword } from '@/lib/crypto';
import { closeRealMT5Positions, MT5ClosedPosition } from '@/lib/mt5';
import {
  buildFleetAccountKey,
  deprovisionCopierContainerIfIdle,
  dispatchCopierCommand,
  generateFleetSyncKey,
  getSignalServerUrl,
  isFleetExecutionEnabled,
  provisionCopierContainer,
  syncFleetCopierConfig,
} from '@/lib/fleet';

interface RouteContext {
  params: Promise<{ id: string }>;
}

type DisconnectPositionPolicy = 'CLOSE_ALL' | 'KEEP_OPEN';

interface DisconnectRequestBody {
  status?: string;
  action?: string;
  closeOpenPositions?: boolean;
  copierAccountId?: string;
  lotSizingMode?: 'PROPORTIONAL' | 'FIXED';
  lotSize?: number;
  lotMultiplier?: number;
  emergencyStopEquity?: number;
  maxOpenTrades?: number;
}

interface FailedClose {
  ticket?: number;
  symbol?: string;
  error?: string;
}

interface CloseOutcome {
  attempted: boolean;
  closed: MT5ClosedPosition[];
  failed: FailedClose[];
  queued: boolean;
  error?: string;
}

const EMPTY_OUTCOME: CloseOutcome = { attempted: false, closed: [], failed: [], queued: false };

async function parseBody(req: NextRequest): Promise<DisconnectRequestBody> {
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object') {
      return raw as DisconnectRequestBody;
    }
  } catch {
    // empty / invalid body -> defaults
  }
  return {};
}

/** Open copier tickets that belong to this subscription (or legacy logs without a subscriptionId). */
async function getOpenSubscriptionTickets(sub: ISubscription): Promise<number[]> {
  const logs = await TradeLog.find({
    copierUserId: sub.copierUserId,
    status: 'OPEN',
    $or: [
      { subscriptionId: sub._id },
      { strategyId: sub.strategyId, subscriptionId: { $exists: false } },
    ],
  })
    .select('copierTicket')
    .lean();

  return Array.from(
    new Set(logs.map((l) => Number(l.copierTicket)).filter((t) => Number.isFinite(t) && t > 0))
  );
}

/** Resolves the copier MT5 password for legacy (Python worker) close execution. Never logged. */
async function resolveLegacyPassword(sub: ISubscription): Promise<string | null> {
  if (sub.encryptedPassword && sub.iv && sub.tag) {
    try {
      return decryptPassword(sub.encryptedPassword, sub.iv, sub.tag);
    } catch {
      // fall through to CopierAccount
    }
  }
  const acc = await CopierAccount.findOne({
    userId: sub.copierUserId,
    login: sub.mt5Login,
    server: sub.mt5Server,
  }).lean();
  if (acc?.encryptedPassword && acc.iv && acc.tag) {
    try {
      return decryptPassword(acc.encryptedPassword, acc.iv, acc.tag);
    } catch {
      return null;
    }
  }
  return null;
}

async function closeSubscriptionPositions(
  sub: ISubscription,
  tickets: number[]
): Promise<CloseOutcome> {
  const useFleet = isFleetExecutionEnabled() && Boolean(getSignalServerUrl());

  if (useFleet) {
    // The EA also closes any in-memory tracked positions for this strategy, so dispatch even if
    // the DB has no open tickets recorded.
    const res = await dispatchCopierCommand({
      accountKey: sub.fleetAccountKey || undefined,
      copierUserId: String(sub.copierUserId),
      mt5Login: sub.mt5Login,
      mt5Server: sub.mt5Server,
      action: 'CLOSE_STRATEGY',
      strategyId: String(sub.strategyId),
      subscriptionId: String(sub._id),
      tickets,
      waitMs: 8000,
    });
    return {
      attempted: true,
      closed: res.closed.map((c) => ({
        ticket: Number(c.ticket),
        symbol: c.symbol,
        closePrice: Number(c.closePrice),
        profit: Number(c.profit),
      })),
      failed: res.failed,
      queued: res.ok && res.queued,
      error: res.ok ? res.error : res.error || 'Failed to reach the copier terminal.',
    };
  }

  if (tickets.length === 0) {
    return { ...EMPTY_OUTCOME, attempted: true };
  }

  const password = await resolveLegacyPassword(sub);
  if (!password) {
    return {
      attempted: true,
      closed: [],
      failed: tickets.map((t) => ({ ticket: t, error: 'MT5 credentials unavailable' })),
      queued: false,
      error: 'Stored MT5 credentials could not be decrypted; positions were left open.',
    };
  }

  const outcome: CloseOutcome = { attempted: true, closed: [], failed: [], queued: false };
  // Sequential: the legacy worker drives a single MT5 terminal session.
  for (const ticket of tickets) {
    const res = await closeRealMT5Positions({
      server: sub.mt5Server,
      login: sub.mt5Login,
      password,
      ticket,
    });
    outcome.closed.push(...res.closed);
    if (!res.success) {
      outcome.failed.push(
        ...(res.failed.length > 0 ? res.failed : [{ ticket, error: res.error || 'Close failed' }])
      );
    }
  }
  return outcome;
}

/** Marks closed tickets in TradeLog and attributes realized P&L to the subscription cycle. */
async function recordClosedPositions(sub: ISubscription, closed: MT5ClosedPosition[]): Promise<void> {
  if (closed.length === 0) return;
  const now = new Date();
  let realized = 0;

  for (const item of closed) {
    const profit = Number(Number(item.profit || 0).toFixed(2));
    const res = await TradeLog.updateMany(
      { copierUserId: sub.copierUserId, copierTicket: Number(item.ticket), status: 'OPEN' },
      {
        $set: {
          status: 'CLOSED',
          closePrice: Number(item.closePrice),
          closeTime: now,
          profit,
          realizedProfit: profit,
        },
      }
    );
    // In fleet mode the Signal Server already recorded these (modifiedCount === 0) - avoid double counting.
    if (res.modifiedCount > 0 && Number.isFinite(profit)) {
      realized += profit;
    }
  }

  if (realized !== 0) {
    await Subscription.updateOne(
      { _id: sub._id },
      { $inc: { cycleNetProfit: Number(realized.toFixed(2)) } }
    );
  }

  try {
    await mongoose.connection.db
      ?.collection('copier_snapshots')
      ?.updateMany(
        { copierUserId: sub.copierUserId },
        { $pull: { positions: { ticket: { $in: closed.map((c) => Number(c.ticket)) } } } } as unknown as Record<
          string,
          unknown
        >
      );
  } catch {
    // snapshot cache is overwritten on the next EA heartbeat
  }
}

async function handlePATCH(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;

    const token = req.cookies.get('token')?.value;
    const authHeader = req.headers.get('authorization');
    const actualToken = token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);

    const user = actualToken ? verifyToken(actualToken) : null;
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid subscription ID.' }, { status: 400 });
    }

    const body = await parseBody(req);
    const requestedStatus = String(body.status || '').toUpperCase();
    const isResumeRequest =
      requestedStatus === 'ACTIVE' || String(body.action || '').toUpperCase() === 'RESUME';

    await connectToDatabase();

    const existing = await Subscription.findById(id).lean();
    if (!existing) {
      return NextResponse.json({ error: 'Subscription not found.' }, { status: 404 });
    }
    if (String(existing.copierUserId) !== user.userId && user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // ── BRANCH A: RESUME PAUSED SUBSCRIPTION FOR $0 (WHILE PAID MONTH IS STILL ACTIVE) ──
    if (isResumeRequest) {
      const now = new Date();

      if (existing.status === 'ACTIVE') {
        return NextResponse.json(
          { error: `You are already actively copying ${existing.traderName}.` },
          { status: 400 }
        );
      }
      if (existing.status !== 'PAUSED') {
        return NextResponse.json(
          {
            error: `Cannot resume a ${String(existing.status).toLowerCase()} subscription. Please subscribe again.`,
          },
          { status: 400 }
        );
      }

      const expiryDate = new Date(existing.expiryDate);
      if (Number.isNaN(expiryDate.getTime()) || expiryDate <= now) {
        await Subscription.updateOne(
          { _id: existing._id, status: 'PAUSED' },
          { $set: { status: 'EXPIRED' } }
        );
        return NextResponse.json(
          {
            error: `Your paid month for ${existing.traderName} has expired. Subscribe again to start a new 30-day cycle.`,
            expired: true,
          },
          { status: 400 }
        );
      }

      const strategy = await Strategy.findById(existing.strategyId);
      if (!strategy) {
        return NextResponse.json({ error: 'Strategy no longer exists.' }, { status: 404 });
      }
      if (strategy.verifiedStatus !== 'VERIFIED') {
        return NextResponse.json(
          { error: `${strategy.traderName}'s strategy is currently paused or unavailable.` },
          { status: 400 }
        );
      }

      const settings = await getPlatformSettings();
      if ((strategy.subscribersCount || 0) >= settings.maxCopiersPerTrader) {
        return NextResponse.json(
          {
            error: `${strategy.traderName} has reached the maximum of ${settings.maxCopiersPerTrader} active copiers right now.`,
          },
          { status: 400 }
        );
      }

      const agentPrice = settings.syncAgentMonthlyPrice ?? 10;
      const [maxAllowed, activeSubsCount] = await Promise.all([
        getActiveSyncAgentCount(String(existing.copierUserId)),
        Subscription.countDocuments({
          copierUserId: existing.copierUserId,
          status: 'ACTIVE',
          expiryDate: { $gt: now },
        }),
      ]);

      if (maxAllowed === 0) {
        return NextResponse.json(
          {
            error: `You need an active Sync Agent ($${agentPrice.toFixed(2)}/month) to resume copying ${existing.traderName}.`,
            upgradeRequired: true,
            agentRequired: true,
            agentPrice,
          },
          { status: 403 }
        );
      }

      if (activeSubsCount >= maxAllowed) {
        return NextResponse.json(
          {
            error: `All ${maxAllowed} Sync Agent${maxAllowed === 1 ? ' is' : 's are'} currently copying another leader. Pause an active leader first or buy another Sync Agent ($${agentPrice.toFixed(2)}/month) to resume ${existing.traderName}.`,
            upgradeRequired: true,
            agentRequired: true,
            agentPrice,
          },
          { status: 403 }
        );
      }

      // Resolve target CopierAccount (either explicitly chosen or the subscription's saved MT5)
      let targetAccount = body.copierAccountId && mongoose.Types.ObjectId.isValid(body.copierAccountId)
        ? await CopierAccount.findOne({
            _id: body.copierAccountId,
            userId: existing.copierUserId,
          })
        : await CopierAccount.findOne({
            userId: existing.copierUserId,
            login: existing.mt5Login,
            server: existing.mt5Server,
          });

      if (!targetAccount) {
        targetAccount = await CopierAccount.findOne({
          userId: existing.copierUserId,
        }).sort({ createdAt: 1 });
      }

      const resolvedLogin = targetAccount?.login || existing.mt5Login;
      const resolvedServer = targetAccount?.server || existing.mt5Server;
      const resolvedFleetKey =
        existing.fleetAccountKey ||
        buildFleetAccountKey('COPIER', resolvedLogin, resolvedServer);

      // Guard against duplicate active subscription of same leader on same MT5
      const duplicateActive = await Subscription.findOne({
        copierUserId: existing.copierUserId,
        strategyId: existing.strategyId,
        mt5Login: resolvedLogin,
        mt5Server: resolvedServer,
        status: 'ACTIVE',
        expiryDate: { $gt: now },
        _id: { $ne: existing._id },
      }).lean();

      if (duplicateActive) {
        return NextResponse.json(
          {
            error: `MT5 #${resolvedLogin} is already actively copying ${existing.traderName}.`,
          },
          { status: 400 }
        );
      }

      const updateFields: Record<string, unknown> = {
        status: 'ACTIVE',
        mt5Login: resolvedLogin,
        mt5Server: resolvedServer,
        fleetAccountKey: resolvedFleetKey,
      };
      if (targetAccount?.encryptedPassword && targetAccount.iv && targetAccount.tag) {
        updateFields.encryptedPassword = targetAccount.encryptedPassword;
        updateFields.iv = targetAccount.iv;
        updateFields.tag = targetAccount.tag;
        updateFields.currentBalance = targetAccount.balance ?? existing.currentBalance;
        updateFields.currentEquity = targetAccount.equity ?? existing.currentEquity;
      }
      if (body.lotSizingMode === 'PROPORTIONAL' || body.lotSizingMode === 'FIXED') {
        updateFields.lotSizingMode = body.lotSizingMode;
      }
      if (typeof body.lotSize === 'number' && Number.isFinite(body.lotSize) && body.lotSize >= 0.01) {
        updateFields.lotSize = body.lotSize;
      }
      if (
        typeof body.lotMultiplier === 'number' &&
        Number.isFinite(body.lotMultiplier) &&
        body.lotMultiplier >= 0.1
      ) {
        updateFields.lotMultiplier = Math.min(5, body.lotMultiplier);
      }
      if (
        typeof body.emergencyStopEquity === 'number' &&
        Number.isFinite(body.emergencyStopEquity) &&
        body.emergencyStopEquity >= 0
      ) {
        updateFields.emergencyStopEquity =
          body.emergencyStopEquity > 0 ? body.emergencyStopEquity : undefined;
      }
      if (
        typeof body.maxOpenTrades === 'number' &&
        Number.isFinite(body.maxOpenTrades) &&
        body.maxOpenTrades >= 1
      ) {
        updateFields.maxOpenTrades = Math.min(20, Math.round(body.maxOpenTrades));
      }

      const resumedSub = await Subscription.findOneAndUpdate(
        { _id: existing._id, status: 'PAUSED' },
        {
          $set: updateFields,
          $unset: { pausedAt: '', cancelledAt: '' },
        },
        { new: true }
      );

      if (!resumedSub) {
        return NextResponse.json(
          { error: 'Subscription could not be resumed right now. Please refresh and try again.' },
          { status: 409 }
        );
      }

      const newActiveCount = await Subscription.countDocuments({
        strategyId: resumedSub.strategyId,
        status: 'ACTIVE',
      });
      await Strategy.findByIdAndUpdate(resumedSub.strategyId, {
        subscribersCount: newActiveCount,
      });

      if (targetAccount) {
        targetAccount.connectedStrategyId = resumedSub.strategyId;
        targetAccount.connectedStrategyTitle = resumedSub.strategyTitle;
        targetAccount.connectedTraderName = resumedSub.traderName;
        targetAccount.connectedSubscriptionId = resumedSub._id;
        if (!targetAccount.fleetSyncKey) {
          targetAccount.fleetSyncKey = generateFleetSyncKey();
        }
        await targetAccount.save();
      }

      // Sync Fleet & ensure copier MT5 room is running
      if (isFleetExecutionEnabled()) {
        const plainPassword = await resolveLegacyPassword(resumedSub);
        if (plainPassword) {
          const syncKey = targetAccount?.fleetSyncKey || generateFleetSyncKey();
          const prov = await provisionCopierContainer({
            copierUserId: String(resumedSub.copierUserId),
            mt5Login: resumedSub.mt5Login,
            mt5Server: resumedSub.mt5Server,
            mt5MasterPassword: plainPassword,
            syncKey,
            accountKey: resolvedFleetKey,
            startupSymbol: targetAccount?.defaultSymbol || resumedSub.defaultSymbol,
          }).catch(() => null);
          if (prov && !prov.skipped) {
            const nextStatus = prov.ok ? prov.status || 'RUNNING' : 'ERROR';
            if (targetAccount) {
              targetAccount.fleetNodeId = prov.nodeId;
              targetAccount.fleetContainerId = prov.containerId;
              targetAccount.fleetStatus = nextStatus;
              await targetAccount.save().catch(() => null);
            }
            await Subscription.findByIdAndUpdate(resumedSub._id, {
              fleetNodeId: prov.nodeId,
              fleetStatus: nextStatus,
            }).catch(() => null);
          }
        }
        await syncFleetCopierConfig({
          accountKey: resolvedFleetKey,
          copierUserId: String(resumedSub.copierUserId),
          mt5Login: resumedSub.mt5Login,
          mt5Server: resumedSub.mt5Server,
        }).catch(() => null);
      }

      const expiryLabel = expiryDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });

      return NextResponse.json({
        success: true,
        resumed: true,
        amountCharged: 0,
        message: `Resumed copying ${resumedSub.traderName} for $0 (already paid until ${expiryLabel}).`,
        subscription: {
          id: String(resumedSub._id),
          status: resumedSub.status,
          mt5Login: resumedSub.mt5Login,
          mt5Server: resumedSub.mt5Server,
          expiryDate: resumedSub.expiryDate.toISOString(),
        },
      });
    }

    // ── BRANCH B: PAUSE ACTIVE SUBSCRIPTION (KEEPS REMAINING PAID MONTH UNTIL expiryDate) ──
    if (body.closeOpenPositions !== undefined && typeof body.closeOpenPositions !== 'boolean') {
      return NextResponse.json(
        { error: 'closeOpenPositions must be a boolean.' },
        { status: 400 }
      );
    }
    const closeOpenPositions = body.closeOpenPositions === true;
    const policy: DisconnectPositionPolicy = closeOpenPositions ? 'CLOSE_ALL' : 'KEEP_OPEN';

    const now = new Date();
    const isStillWithinPaidMonth =
      existing.expiryDate && new Date(existing.expiryDate).getTime() > now.getTime();
    const targetNextStatus: 'PAUSED' | 'CANCELLED' =
      requestedStatus === 'CANCELLED' && !isStillWithinPaidMonth
        ? 'CANCELLED'
        : isStillWithinPaidMonth
          ? 'PAUSED'
          : 'CANCELLED';

    // 1. Atomic ACTIVE -> PAUSED (or CANCELLED if already past expiry) transition
    const sub = await Subscription.findOneAndUpdate(
      { _id: id, status: 'ACTIVE' },
      {
        $set: {
          status: targetNextStatus,
          ...(targetNextStatus === 'PAUSED'
            ? { pausedAt: now }
            : { cancelledAt: now }),
          disconnectPositionPolicy: policy,
        },
      },
      { new: true }
    );
    if (!sub) {
      return NextResponse.json(
        { error: `Subscription is already ${String(existing.status).toLowerCase()}.` },
        { status: 400 }
      );
    }

    const activeCount = await Subscription.countDocuments({
      strategyId: sub.strategyId,
      status: 'ACTIVE',
    });
    await Strategy.findByIdAndUpdate(sub.strategyId, { subscribersCount: activeCount });

    // Re-point CopierAccount to another active subscription on the same MT5 if one exists;
    // only clear connectedStrategy* when no active subscriptions remain on that MT5 account.
    const remainingSub = await Subscription.findOne({
      copierUserId: sub.copierUserId,
      mt5Login: sub.mt5Login,
      mt5Server: sub.mt5Server,
      status: 'ACTIVE',
      expiryDate: { $gt: new Date() },
      _id: { $ne: sub._id },
    })
      .sort({ createdAt: -1 })
      .lean();

    if (remainingSub) {
      await CopierAccount.updateMany(
        { connectedSubscriptionId: sub._id },
        {
          $set: {
            connectedStrategyId: remainingSub.strategyId,
            connectedStrategyTitle: remainingSub.strategyTitle,
            connectedTraderName: remainingSub.traderName,
            connectedSubscriptionId: remainingSub._id,
          },
        }
      );
    } else {
      await CopierAccount.updateMany(
        { connectedSubscriptionId: sub._id },
        {
          $unset: {
            connectedStrategyId: '',
            connectedStrategyTitle: '',
            connectedTraderName: '',
            connectedSubscriptionId: '',
          },
        }
      );
    }

    // 2. Instant signal cutoff: push the reduced subscription list to the copier EA
    await syncFleetCopierConfig({
      accountKey: sub.fleetAccountKey || undefined,
      copierUserId: String(sub.copierUserId),
      mt5Login: sub.mt5Login,
      mt5Server: sub.mt5Server,
    }).catch(() => null);

    // 3. Handle open copied positions per the user's choice
    const openTickets = await getOpenSubscriptionTickets(sub);
    const outcome = closeOpenPositions
      ? await closeSubscriptionPositions(sub, openTickets).catch(
          (err: unknown): CloseOutcome => ({
            attempted: true,
            closed: [],
            failed: [],
            queued: false,
            error: err instanceof Error ? err.message : 'Failed to close positions.',
          })
        )
      : EMPTY_OUTCOME;

    await recordClosedPositions(sub, outcome.closed);
    if (outcome.closed.length > 0) {
      await Subscription.updateOne(
        { _id: sub._id },
        { $set: { closedOnDisconnectCount: outcome.closed.length } }
      );
    }

    // 4. Stop the copier terminal if idle - but keep it alive while a close is pending/failed
    const closePending =
      closeOpenPositions && (outcome.queued || outcome.failed.length > 0 || Boolean(outcome.error));
    if (isFleetExecutionEnabled() && !closePending) {
      await deprovisionCopierContainerIfIdle({
        copierUserId: String(sub.copierUserId),
        mt5Login: sub.mt5Login,
        mt5Server: sub.mt5Server,
        excludeSubscriptionId: String(sub._id),
      }).catch(() => null);
    }

    // 5. Build user-facing summary
    const expiryLabel = sub.expiryDate
      ? new Date(sub.expiryDate).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        })
      : '';
    const parts: string[] = [
      targetNextStatus === 'PAUSED'
        ? `Paused copying "${sub.strategyTitle}". Your Sync Agent slot is now free.`
        : `Disconnected from "${sub.strategyTitle}". New trades will no longer be copied.`,
    ];
    if (!closeOpenPositions) {
      parts.push(
        openTickets.length > 0
          ? `${openTickets.length} open position(s) were kept open - manage them manually on MT5.`
          : 'No open copied positions.'
      );
    } else if (outcome.closed.length > 0) {
      const pnl = outcome.closed.reduce((s, c) => s + Number(c.profit || 0), 0);
      parts.push(
        `Closed ${outcome.closed.length} position(s) (realized P/L: ${pnl >= 0 ? '+' : '-'}$${Math.abs(pnl).toFixed(2)}).`
      );
    } else if (outcome.queued) {
      parts.push('Close instruction queued - positions will close as soon as your MT5 terminal responds.');
    } else if (outcome.failed.length === 0 && !outcome.error) {
      parts.push('No open copied positions to close.');
    }
    if (outcome.failed.length > 0 || (closeOpenPositions && outcome.error && !outcome.queued)) {
      parts.push(
        `Some positions could not be closed${outcome.error ? ` (${outcome.error})` : ''} - please close them manually on MT5.`
      );
    }
    if (targetNextStatus === 'PAUSED' && expiryLabel) {
      parts.push(`You can resume copying ${sub.traderName} for free anytime until ${expiryLabel}.`);
    }

    return NextResponse.json({
      success: true,
      message: parts.join(' '),
      subscription: {
        id: String(sub._id),
        status: sub.status,
        disconnectPositionPolicy: policy,
      },
      positions: {
        policy,
        openBefore: openTickets.length,
        closed: outcome.closed,
        failed: outcome.failed,
        queued: outcome.queued,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to cancel subscription';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const PATCH = withAudit(handlePATCH);
