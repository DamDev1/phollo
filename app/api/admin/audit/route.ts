import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectToDatabase from '@/lib/mongodb';
import { verifyToken } from '@/lib/auth';
import { decryptPassword } from '@/lib/crypto';
import { buildNotificationEmailHtml, sendEmail } from '@/lib/email';
import AuditLog from '@/models/AuditLog';
import Strategy from '@/models/Strategy';
import CopierAccount from '@/models/CopierAccount';
import User from '@/models/User';
import {
  buildFleetAccountKey,
  generateFleetSyncKey,
  isFleetExecutionEnabled,
  pingFleetHealth,
  provisionCopierContainer,
  provisionMasterContainer,
  syncFleetCopierConfig,
} from '@/lib/fleet';
import { recordAuditEvent } from '@/lib/audit';

function requireAdmin(req: NextRequest) {
  const cookieToken = req.cookies.get('token')?.value;
  const authHeader = req.headers.get('authorization');
  const token =
    cookieToken ||
    (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);

  if (!token) return { error: 'Unauthorized', status: 401 as const };
  const user = verifyToken(token);
  if (!user) return { error: 'Unauthorized', status: 401 as const };
  if (user.role !== 'ADMIN') return { error: 'Forbidden', status: 403 as const };
  return { user };
}

function getRangeStart(range: string): Date {
  const now = Date.now();
  switch (range) {
    case '1h':
      return new Date(now - 60 * 60 * 1000);
    case '7d':
      return new Date(now - 7 * 24 * 60 * 60 * 1000);
    case '30d':
      return new Date(now - 30 * 24 * 60 * 60 * 1000);
    case '24h':
    default:
      return new Date(now - 24 * 60 * 60 * 1000);
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    await connectToDatabase();

    const params = req.nextUrl.searchParams;
    const category = (params.get('category') || 'ALL').toUpperCase();
    const level = (params.get('level') || 'ALL').toUpperCase();
    const statusGroup = (params.get('statusGroup') || 'ALL').toUpperCase();
    const range = params.get('range') || '24h';
    const search = (params.get('search') || '').trim();
    const includeFleet = params.get('pingFleet') !== '0';
    const limitRaw = Number(params.get('limit') || 100);
    const limit = Math.min(200, Math.max(10, Number.isFinite(limitRaw) ? limitRaw : 100));

    const since = getRangeStart(range);
    const baseTimeFilter: Record<string, unknown> = {
      createdAt: { $gte: since },
    };

    const query: Record<string, unknown> = { ...baseTimeFilter };

    if (
      category !== 'ALL' &&
      ['API', 'FLEET', 'PAYMENT', 'ADMIN', 'AUTH', 'SYSTEM'].includes(category)
    ) {
      query.category = category;
    }

    if (level !== 'ALL' && ['INFO', 'WARN', 'ERROR'].includes(level)) {
      query.level = level;
    }

    if (statusGroup === '2XX') {
      query.statusCode = { $gte: 200, $lt: 300 };
    } else if (statusGroup === '4XX') {
      query.statusCode = { $gte: 400, $lt: 500 };
    } else if (statusGroup === '5XX') {
      query.$or = [{ statusCode: { $gte: 500 } }, { statusCode: 0 }];
    }

    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      const searchCond = {
        $or: [
          { route: rx },
          { summary: rx },
          { errorMessage: rx },
          { actorEmail: rx },
          { method: rx },
        ],
      };
      if (query.$or) {
        query.$and = [{ $or: query.$or }, searchCond];
        delete query.$or;
      } else {
        query.$or = searchCond.$or;
      }
    }

    const [logs, summaryAgg] = await Promise.all([
      AuditLog.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      AuditLog.aggregate<{
        _id: null;
        total: number;
        errors: number;
        warnings: number;
        slow: number;
        avgDurationMs: number;
      }>([
        { $match: baseTimeFilter },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            errors: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$level', 'ERROR'] },
                      { $gte: ['$statusCode', 500] },
                      { $eq: ['$statusCode', 0] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            warnings: {
              $sum: {
                $cond: [{ $eq: ['$level', 'WARN'] }, 1, 0],
              },
            },
            slow: {
              $sum: {
                $cond: [{ $gte: ['$durationMs', 2000] }, 1, 0],
              },
            },
            avgDurationMs: { $avg: '$durationMs' },
          },
        },
      ]),
    ]);

    const agg = summaryAgg[0] || {
      total: 0,
      errors: 0,
      warnings: 0,
      slow: 0,
      avgDurationMs: 0,
    };

    const errorRatePercent =
      agg.total > 0 ? Number(((agg.errors / agg.total) * 100).toFixed(1)) : 0;

    let fleetHealth = null;
    if (includeFleet) {
      const [liveProbe, strategies, copierAccounts, users] = await Promise.all([
        pingFleetHealth(),
        Strategy.find({})
          .select(
            'traderName strategyTitle mt5Login mt5Server verifiedStatus fleetStatus fleetLastHeartbeatAt balance equity'
          )
          .sort({ updatedAt: -1 })
          .lean(),
        CopierAccount.find({})
          .select(
            'userId accountName login server status fleetStatus fleetLastHeartbeatAt lastSyncTime connectedTraderName balance equity'
          )
          .sort({ updatedAt: -1 })
          .lean(),
        User.find({ role: 'COPIER' }).select('name email').lean(),
      ]);

      const userMap = new Map(
        users.map((u) => [String(u._id), { name: u.name, email: u.email }])
      );
      const runningSet = new Set(liveProbe.runningContainerKeys);
      const orchestratorUp = liveProbe.orchestrator.reachable;
      const signalServerUp = liveProbe.signalServer.reachable;
      const isFleetMode = liveProbe.executionMode === 'fleet';
      const nowMs = Date.now();
      const FRESH_HEARTBEAT_MS = 3 * 60 * 1000;

      const isAgentLiveRunning = (key: string, freshHeartbeat: boolean): boolean => {
        if (!isFleetMode) {
          return freshHeartbeat;
        }
        if (!orchestratorUp && !signalServerUp) {
          return false;
        }
        if (orchestratorUp) {
          // Orchestrator performs live PID verification on /fleet/status — trust it immediately (zero 3-min lag)
          return runningSet.has(key);
        }
        // Orchestrator unreachable, Signal Server reachable: trust only a live recent EA heartbeat
        return freshHeartbeat;
      };

      const droppedAlerts: Array<{
        role: 'MASTER' | 'COPIER';
        id: string;
        label: string;
        login: string;
        server: string;
      }> = [];

      const masterAccounts = strategies.map((s) => {
        const key = buildFleetAccountKey('MASTER', s.mt5Login, s.mt5Server);
        const hbMs = s.fleetLastHeartbeatAt
          ? new Date(s.fleetLastHeartbeatAt).getTime()
          : 0;
        const freshHeartbeat = hbMs > 0 && nowMs - hbMs <= FRESH_HEARTBEAT_MS;
        const running = isAgentLiveRunning(key, freshHeartbeat);
        const errored = s.fleetStatus === 'ERROR';

        if (isFleetMode && orchestratorUp && s.fleetStatus === 'RUNNING' && !running) {
          droppedAlerts.push({
            role: 'MASTER',
            id: String(s._id),
            label: s.traderName,
            login: s.mt5Login,
            server: s.mt5Server,
          });
        }

        return {
          id: String(s._id),
          role: 'MASTER' as const,
          label: s.traderName,
          subLabel: s.strategyTitle,
          login: s.mt5Login,
          server: s.mt5Server,
          verifiedStatus: s.verifiedStatus,
          fleetStatus:
            isFleetMode && orchestratorUp && s.fleetStatus === 'RUNNING' && !running
              ? 'STOPPED'
              : s.fleetStatus || 'NONE',
          health: errored
            ? ('ERROR' as const)
            : running
              ? ('ONLINE' as const)
              : ('OFFLINE' as const),
          lastHeartbeatAt: s.fleetLastHeartbeatAt
            ? new Date(s.fleetLastHeartbeatAt).toISOString()
            : null,
          equity: s.equity ?? s.balance ?? 0,
        };
      });

      const copierNodes = copierAccounts.map((acc) => {
        const owner = userMap.get(String(acc.userId));
        const key = buildFleetAccountKey('COPIER', acc.login, acc.server);
        const hbMs = acc.fleetLastHeartbeatAt
          ? new Date(acc.fleetLastHeartbeatAt).getTime()
          : 0;
        const freshHeartbeat = hbMs > 0 && nowMs - hbMs <= FRESH_HEARTBEAT_MS;
        const errored =
          acc.status === 'AUTH_ERROR' || acc.fleetStatus === 'ERROR';
        const running = !errored && isAgentLiveRunning(key, freshHeartbeat);

        if (isFleetMode && orchestratorUp && acc.fleetStatus === 'RUNNING' && !running) {
          droppedAlerts.push({
            role: 'COPIER',
            id: String(acc._id),
            label: owner?.name || acc.accountName || `MT5 #${acc.login}`,
            login: acc.login,
            server: acc.server,
          });
        }

        return {
          id: String(acc._id),
          userId: String(acc.userId),
          role: 'COPIER' as const,
          label: owner?.name || acc.accountName || `MT5 #${acc.login}`,
          subLabel: owner?.email || acc.connectedTraderName || '',
          connectedTraderName: acc.connectedTraderName || null,
          login: acc.login,
          server: acc.server,
          accountStatus: acc.status,
          fleetStatus:
            isFleetMode && orchestratorUp && acc.fleetStatus === 'RUNNING' && !running
              ? 'STOPPED'
              : acc.fleetStatus || 'NONE',
          health: errored
            ? ('ERROR' as const)
            : running
              ? ('ONLINE' as const)
              : ('OFFLINE' as const),
          lastHeartbeatAt: hbMs > 0 ? new Date(hbMs).toISOString() : null,
          equity: acc.equity ?? acc.balance ?? 0,
        };
      });

      // Atomically mark newly-dropped MT5s as STOPPED, log ERROR audit events, and email Admin once per drop
      if (droppedAlerts.length > 0) {
        const confirmedDrops: typeof droppedAlerts = [];
        await Promise.all(
          droppedAlerts.map(async (item) => {
            const updated =
              item.role === 'MASTER'
                ? await Strategy.findOneAndUpdate(
                    { _id: item.id, fleetStatus: 'RUNNING' },
                    { $set: { fleetStatus: 'STOPPED' } }
                  ).lean()
                : await CopierAccount.findOneAndUpdate(
                    { _id: item.id, fleetStatus: 'RUNNING' },
                    { $set: { fleetStatus: 'STOPPED' } }
                  ).lean();

            if (updated) {
              confirmedDrops.push(item);
              await recordAuditEvent({
                category: 'FLEET',
                level: 'ERROR',
                method: 'MONITOR',
                route: 'fleet://monitor',
                statusCode: 503,
                actorRole: 'SYSTEM',
                summary: `MT5 offline: ${item.label} (${item.role === 'MASTER' ? 'Leader' : 'Copier'} #${item.login})`,
                errorMessage: `MT5 terminal #${item.login} on ${item.server} is no longer running while Fleet Orchestrator is online.`,
                metadata: {
                  role: item.role,
                  id: item.id,
                  login: item.login,
                  server: item.server,
                },
              });
            }
          })
        );

        const adminEmail = process.env.ADMIN_EMAIL?.trim();
        if (confirmedDrops.length > 0 && adminEmail) {
          const listSummary = confirmedDrops
            .map(
              (d) =>
                `• ${d.label} (${d.role === 'MASTER' ? 'Leader' : 'Copier'} #${d.login} · ${d.server})`
            )
            .join('\n');
          const title =
            confirmedDrops.length === 1
              ? `MT5 Terminal Offline: ${confirmedDrops[0].label}`
              : `${confirmedDrops.length} MT5 Terminals Dropped Offline`;
          const message = `The Fleet Orchestrator is online, but the following MT5 terminal${
            confirmedDrops.length === 1 ? ' closed' : 's closed'
          } unexpectedly:\n\n${listSummary}\n\nOpen Admin Audit & Monitor to restart them in 1 click.`;

          void sendEmail({
            to: adminEmail,
            subject: `[Phollo Alert] ${title}`,
            html: buildNotificationEmailHtml({
              title,
              message,
              eyebrow: 'MT5 Offline Alert',
              actionLabel: 'Open Audit & Monitor →',
              actionUrl: `${(process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')}/admin/audit`,
              tone: 'danger',
            }),
            text: message,
          }).catch(() => null);
        }
      }

      const allAgents = [...masterAccounts, ...copierNodes];
      fleetHealth = {
        ...liveProbe,
        counts: {
          total: allAgents.length,
          online: allAgents.filter((a) => a.health === 'ONLINE').length,
          offline: allAgents.filter((a) => a.health === 'OFFLINE').length,
          errored: allAgents.filter((a) => a.health === 'ERROR').length,
          masters: masterAccounts.length,
          copiers: copierNodes.length,
        },
        masters: masterAccounts,
        copiers: copierNodes,
      };
    }

    return NextResponse.json({
      range,
      summary: {
        total: agg.total,
        errors: agg.errors,
        warnings: agg.warnings,
        slow: agg.slow,
        avgDurationMs: Math.round(agg.avgDurationMs || 0),
        errorRatePercent,
      },
      logs: logs.map((l) => ({
        id: String(l._id),
        category: l.category,
        level: l.level,
        method: l.method,
        route: l.route,
        statusCode: l.statusCode,
        durationMs: l.durationMs,
        actorId: l.actorId || null,
        actorEmail: l.actorEmail || null,
        actorRole: l.actorRole,
        ip: l.ip || null,
        summary: l.summary,
        errorMessage: l.errorMessage || null,
        metadata: l.metadata || null,
        createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : new Date().toISOString(),
      })),
      fleetHealth,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to load audit logs.',
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    await connectToDatabase();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '').toUpperCase();

    if (action !== 'START_AGENT') {
      return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
    }

    if (!isFleetExecutionEnabled()) {
      return NextResponse.json(
        { error: 'EXECUTION_MODE=fleet is not enabled on this server.' },
        { status: 400 }
      );
    }

    const role = String(body.role || '').toUpperCase();
    const id = String(body.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid account ID.' }, { status: 400 });
    }

    if (role === 'MASTER') {
      const strategy = await Strategy.findById(id);
      if (!strategy) {
        return NextResponse.json({ error: 'Leader strategy not found.' }, { status: 404 });
      }
      if (!strategy.encryptedInvestorPassword || !strategy.iv || !strategy.tag) {
        return NextResponse.json(
          { error: 'Encrypted investor credentials are missing for this leader.' },
          { status: 400 }
        );
      }

      const plainPass = decryptPassword(
        strategy.encryptedInvestorPassword,
        strategy.iv,
        strategy.tag
      );
      const syncKey = strategy.fleetSyncKey || generateFleetSyncKey();
      if (!strategy.fleetSyncKey) {
        strategy.fleetSyncKey = syncKey;
      }

      const prov = await provisionMasterContainer({
        strategyId: String(strategy._id),
        mt5Login: strategy.mt5Login,
        mt5Server: strategy.mt5Server,
        mt5InvestorPassword: plainPass,
        syncKey,
        traderUserId: String(strategy.userId),
        startupSymbol: strategy.defaultSymbol || strategy.ownershipChallenge?.symbol,
      });

      if (!prov.ok && !prov.skipped) {
        strategy.fleetStatus = 'ERROR';
        await strategy.save().catch(() => null);
        return NextResponse.json(
          { error: prov.error || 'Failed to start Leader MT5 room on Fleet.' },
          { status: 502 }
        );
      }

      strategy.fleetNodeId = prov.nodeId || strategy.fleetNodeId;
      strategy.fleetContainerId = prov.containerId || strategy.fleetContainerId;
      strategy.fleetStatus = prov.status || 'RUNNING';
      await strategy.save();

      await recordAuditEvent({
        category: 'ADMIN',
        level: 'INFO',
        method: 'POST',
        route: '/api/admin/audit',
        statusCode: 200,
        actorId: auth.user.userId,
        actorEmail: auth.user.email,
        actorRole: 'ADMIN',
        summary: `Admin started Leader MT5: ${strategy.traderName} (#${strategy.mt5Login})`,
      });

      return NextResponse.json({
        success: true,
        message: `Started MT5 for Leader ${strategy.traderName} (#${strategy.mt5Login}).`,
      });
    }

    if (role === 'COPIER') {
      const acc = await CopierAccount.findById(id);
      if (!acc) {
        return NextResponse.json({ error: 'Copier MT5 account not found.' }, { status: 404 });
      }
      if (!acc.encryptedPassword || !acc.iv || !acc.tag) {
        return NextResponse.json(
          { error: 'Encrypted trading credentials are missing for this copier account.' },
          { status: 400 }
        );
      }

      const plainPass = decryptPassword(acc.encryptedPassword, acc.iv, acc.tag);
      const syncKey = acc.fleetSyncKey || generateFleetSyncKey();
      const accountKey = buildFleetAccountKey('COPIER', acc.login, acc.server);
      if (!acc.fleetSyncKey) {
        acc.fleetSyncKey = syncKey;
      }

      const prov = await provisionCopierContainer({
        copierUserId: String(acc.userId),
        mt5Login: acc.login,
        mt5Server: acc.server,
        mt5MasterPassword: plainPass,
        syncKey,
        accountKey,
        startupSymbol: acc.defaultSymbol,
      });

      if (!prov.ok && !prov.skipped) {
        acc.fleetStatus = 'ERROR';
        await acc.save().catch(() => null);
        return NextResponse.json(
          { error: prov.error || 'Failed to start Copier MT5 room on Fleet.' },
          { status: 502 }
        );
      }

      acc.fleetNodeId = prov.nodeId || acc.fleetNodeId;
      acc.fleetContainerId = prov.containerId || acc.fleetContainerId;
      acc.fleetStatus = prov.status || 'RUNNING';
      acc.status = 'ONLINE';
      await acc.save();

      await syncFleetCopierConfig({
        accountKey,
        copierUserId: String(acc.userId),
        mt5Login: acc.login,
        mt5Server: acc.server,
      }).catch(() => null);

      await recordAuditEvent({
        category: 'ADMIN',
        level: 'INFO',
        method: 'POST',
        route: '/api/admin/audit',
        statusCode: 200,
        actorId: auth.user.userId,
        actorEmail: auth.user.email,
        actorRole: 'ADMIN',
        summary: `Admin started Copier MT5: ${acc.accountName || acc.login} (#${acc.login})`,
      });

      return NextResponse.json({
        success: true,
        message: `Started MT5 for Copier #${acc.login} (${acc.server}).`,
      });
    }

    return NextResponse.json(
      { error: 'Role must be MASTER or COPIER.' },
      { status: 400 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to start MT5 terminal.',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAdmin(req);
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    await connectToDatabase();
    const mode = req.nextUrl.searchParams.get('mode') || 'info';

    const filter = mode === 'all' ? {} : { level: 'INFO' as const };
    const result = await AuditLog.deleteMany(filter);

    await recordAuditEvent({
      category: 'ADMIN',
      level: 'INFO',
      method: 'DELETE',
      route: '/api/admin/audit',
      statusCode: 200,
      actorId: auth.user.userId,
      actorEmail: auth.user.email,
      actorRole: 'ADMIN',
      summary: `Admin cleared ${result.deletedCount} ${mode === 'all' ? 'audit' : 'routine INFO'} logs`,
    });

    return NextResponse.json({
      ok: true,
      deletedCount: result.deletedCount,
      message: `Cleared ${result.deletedCount} log ${result.deletedCount === 1 ? 'entry' : 'entries'}.`,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to clear audit logs.',
      },
      { status: 500 }
    );
  }
}
