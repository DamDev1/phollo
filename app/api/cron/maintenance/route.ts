import { withAudit } from '@/lib/audit';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Subscription from '@/models/Subscription';
import SyncAgent from '@/models/SyncAgent';
import Strategy from '@/models/Strategy';
import CopierAccount from '@/models/CopierAccount';
import User from '@/models/User';
import { getPlatformSettings } from '@/models/PlatformSettings';
import { sendExpiryReminderEmail } from '@/lib/email';
import { forcePromoteOverdueVerifiedStrategies } from '@/lib/strategyVerification';
import {
  bootstrapActiveFleetRooms,
  deprovisionCopierContainerIfIdle,
  isFleetExecutionEnabled,
  syncFleetCopierConfig,
} from '@/lib/fleet';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(req: NextRequest): { ok: boolean; misconfigured?: boolean } {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    return { ok: false, misconfigured: true };
  }

  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const customHeader = req.headers.get('x-cron-secret')?.trim() || '';
  const provided = bearerToken || customHeader;

  if (!provided) {
    return { ok: false };
  }

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return { ok: false };
  }

  return { ok: crypto.timingSafeEqual(a, b) };
}

async function runMaintenance(req: NextRequest) {
  const auth = isAuthorizedCron(req);
  if (auth.misconfigured) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not configured on the server.' },
      { status: 503 }
    );
  }
  if (!auth.ok) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await connectToDatabase();

  const now = new Date();
  const promotedStrategies = await forcePromoteOverdueVerifiedStrategies();
  const settings = await getPlatformSettings();
  const agentPrice = settings.syncAgentMonthlyPrice ?? 10;

  // 1. Auto-expire overdue PAUSED subscriptions & overdue Sync Agents
  const [pausedExpiredRes, expiredAgentsRes] = await Promise.all([
    Subscription.updateMany(
      { status: 'PAUSED', expiryDate: { $lte: now } },
      { $set: { status: 'EXPIRED' } }
    ),
    SyncAgent.updateMany(
      { status: 'ACTIVE', expiryDate: { $lte: now } },
      { $set: { status: 'EXPIRED' } }
    ),
  ]);
  const expiredPausedSubscriptions = pausedExpiredRes.modifiedCount ?? 0;
  const expiredSyncAgents = expiredAgentsRes.modifiedCount ?? 0;

  // 2. Sweep active subscriptions whose 30-day cycle has expired
  const expiredSubs = await Subscription.find({
    status: 'ACTIVE',
    expiryDate: { $lte: now },
  })
    .select('_id strategyId copierUserId mt5Login mt5Server')
    .lean();

  let expiredSubscriptions = 0;
  let deprovisionedContainers = 0;

  if (expiredSubs.length > 0) {
    const expiredIds = expiredSubs.map((s) => s._id);
    const updateRes = await Subscription.updateMany(
      { _id: { $in: expiredIds }, status: 'ACTIVE' },
      { $set: { status: 'EXPIRED' } }
    );
    expiredSubscriptions = updateRes.modifiedCount ?? expiredIds.length;

    await CopierAccount.updateMany(
      { connectedSubscriptionId: { $in: expiredIds } },
      {
        $unset: {
          connectedStrategyId: '',
          connectedStrategyTitle: '',
          connectedTraderName: '',
          connectedSubscriptionId: '',
        },
      }
    );

    // Recompute subscribersCount per affected strategy
    const affectedStrategyIds = Array.from(
      new Set(expiredSubs.map((s) => String(s.strategyId)).filter(Boolean))
    );
    await Promise.all(
      affectedStrategyIds.map(async (sid) => {
        const activeCount = await Subscription.countDocuments({
          strategyId: sid,
          status: 'ACTIVE',
        });
        await Strategy.findByIdAndUpdate(sid, { subscribersCount: activeCount });
      })
    );

    // Notify Signal Server & deprovision idle copier containers in fleet mode
    const uniqueAccounts = new Map<
      string,
      { copierUserId: string; mt5Login: string; mt5Server: string }
    >();
    for (const sub of expiredSubs) {
      const key = `${String(sub.copierUserId)}|${sub.mt5Login}|${sub.mt5Server}`;
      if (!uniqueAccounts.has(key)) {
        uniqueAccounts.set(key, {
          copierUserId: String(sub.copierUserId),
          mt5Login: sub.mt5Login,
          mt5Server: sub.mt5Server,
        });
      }
    }

    for (const acc of uniqueAccounts.values()) {
      await syncFleetCopierConfig(acc).catch(() => null);
      if (isFleetExecutionEnabled()) {
        const res = await deprovisionCopierContainerIfIdle(acc).catch(() => ({
          deprovisioned: false,
          activeRemaining: 0,
        }));
        if (res.deprovisioned) {
          deprovisionedContainers += 1;
        }
      }
    }
  }

  // 3. Send idempotent 3-day & 24-hour expiry reminder emails for Sync Agents & Subscriptions
  const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const in72h = new Date(now.getTime() + 72 * 60 * 60 * 1000);

  const [agentsDue24h, agentsDue3d, subsDue24h, subsDue3d] = await Promise.all([
    SyncAgent.find({
      status: 'ACTIVE',
      expiryDate: { $gt: now, $lte: in24h },
      reminder24hSentAt: { $exists: false },
    }).limit(50),
    SyncAgent.find({
      status: 'ACTIVE',
      expiryDate: { $gt: in24h, $lte: in72h },
      reminder3dSentAt: { $exists: false },
    }).limit(50),
    Subscription.find({
      status: 'ACTIVE',
      expiryDate: { $gt: now, $lte: in24h },
      reminder24hSentAt: { $exists: false },
    }).limit(50),
    Subscription.find({
      status: 'ACTIVE',
      expiryDate: { $gt: in24h, $lte: in72h },
      reminder3dSentAt: { $exists: false },
    }).limit(50),
  ]);

  const reminderUserIds = Array.from(
    new Set([
      ...agentsDue24h.map((a) => String(a.userId)),
      ...agentsDue3d.map((a) => String(a.userId)),
      ...subsDue24h.map((s) => String(s.copierUserId)),
      ...subsDue3d.map((s) => String(s.copierUserId)),
    ])
  );

  const userLookup = new Map<
    string,
    { name: string; email: string; walletBalance: number }
  >();
  if (reminderUserIds.length > 0) {
    const users = await User.find({ _id: { $in: reminderUserIds } })
      .select('name email walletBalance')
      .lean();
    for (const u of users) {
      userLookup.set(String(u._id), {
        name: u.name || 'Trader',
        email: u.email,
        walletBalance: u.walletBalance || 0,
      });
    }
  }

  const remindersSent = {
    agents24h: 0,
    agents3d: 0,
    subs24h: 0,
    subs3d: 0,
  };

  for (const agent of agentsDue24h) {
    const u = userLookup.get(String(agent.userId));
    if (!u?.email) continue;
    const res = await sendExpiryReminderEmail({
      to: u.email,
      name: u.name,
      itemType: 'SYNC_AGENT',
      itemName: agent.label || 'Sync Agent',
      expiryDate: new Date(agent.expiryDate),
      priceUsd: agentPrice,
      timeframeLabel: '24 hours',
      walletBalance: u.walletBalance,
    }).catch(() => ({ delivered: false }));
    if (res.delivered) {
      agent.reminder24hSentAt = now;
      await agent.save().catch(() => null);
      remindersSent.agents24h += 1;
    }
  }

  for (const agent of agentsDue3d) {
    const u = userLookup.get(String(agent.userId));
    if (!u?.email) continue;
    const res = await sendExpiryReminderEmail({
      to: u.email,
      name: u.name,
      itemType: 'SYNC_AGENT',
      itemName: agent.label || 'Sync Agent',
      expiryDate: new Date(agent.expiryDate),
      priceUsd: agentPrice,
      timeframeLabel: '3 days',
      walletBalance: u.walletBalance,
    }).catch(() => ({ delivered: false }));
    if (res.delivered) {
      agent.reminder3dSentAt = now;
      await agent.save().catch(() => null);
      remindersSent.agents3d += 1;
    }
  }

  for (const sub of subsDue24h) {
    const u = userLookup.get(String(sub.copierUserId));
    const targetEmail = u?.email || sub.copierEmail;
    if (!targetEmail) continue;
    const res = await sendExpiryReminderEmail({
      to: targetEmail,
      name: u?.name || 'Trader',
      itemType: 'SUBSCRIPTION',
      itemName: `${sub.traderName} (${sub.strategyTitle})`,
      expiryDate: new Date(sub.expiryDate),
      priceUsd: sub.monthlyPrice || 0,
      timeframeLabel: '24 hours',
      walletBalance: u?.walletBalance ?? 0,
    }).catch(() => ({ delivered: false }));
    if (res.delivered) {
      sub.reminder24hSentAt = now;
      await sub.save().catch(() => null);
      remindersSent.subs24h += 1;
    }
  }

  for (const sub of subsDue3d) {
    const u = userLookup.get(String(sub.copierUserId));
    const targetEmail = u?.email || sub.copierEmail;
    if (!targetEmail) continue;
    const res = await sendExpiryReminderEmail({
      to: targetEmail,
      name: u?.name || 'Trader',
      itemType: 'SUBSCRIPTION',
      itemName: `${sub.traderName} (${sub.strategyTitle})`,
      expiryDate: new Date(sub.expiryDate),
      priceUsd: sub.monthlyPrice || 0,
      timeframeLabel: '3 days',
      walletBalance: u?.walletBalance ?? 0,
    }).catch(() => ({ delivered: false }));
    if (res.delivered) {
      sub.reminder3dSentAt = now;
      await sub.save().catch(() => null);
      remindersSent.subs3d += 1;
    }
  }

  const fleetBootstrap = isFleetExecutionEnabled()
    ? await bootstrapActiveFleetRooms().catch(() => null)
    : null;

  return NextResponse.json({
    ok: true,
    promotedStrategies,
    expiredSubscriptions,
    expiredPausedSubscriptions,
    expiredSyncAgents,
    deprovisionedContainers,
    remindersSent,
    ...(fleetBootstrap ? { fleetBootstrap } : {}),
    timestamp: now.toISOString(),
  });
}

async function handleGET(req: NextRequest) {
  try {
    return await runMaintenance(req);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Maintenance cron failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function handlePOST(req: NextRequest) {
  try {
    return await runMaintenance(req);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Maintenance cron failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = withAudit(handleGET);
export const POST = withAudit(handlePOST);
