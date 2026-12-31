import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFleetDriver } from './dockerClient.js';

const MAX_BODY_BYTES = 256 * 1024;

function extractBearerToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const xKey = req.headers['x-api-key'];
  if (typeof xKey === 'string') return xKey.trim();
  return '';
}

function safeEqual(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export async function createOrchestratorServer(config = {}) {
  const apiKey =
    config.apiKey ??
    process.env.FLEET_API_KEY?.trim() ??
    process.env.WORKER_API_KEY?.trim() ??
    '';

  const driver = createFleetDriver(config);
  const startedAt = Date.now();
  const peerUrls = String(config.peerUrls ?? process.env.FLEET_PEER_URLS ?? '')
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => /^https?:\/\//i.test(u));

  const peerRequest = async (peerUrl, method, pathname, bodyObj = null, timeoutMs = 20000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {}),
      };
      const res = await fetch(`${peerUrl}${pathname}`, {
        method,
        headers,
        ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {}),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        data: { error: err instanceof Error ? err.message : 'Peer unreachable' },
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const getCombinedFleetStatus = async () => {
    const localStatus = await driver.getFleetStatus();
    if (peerUrls.length === 0) {
      return localStatus;
    }

    const peerResults = await Promise.all(
      peerUrls.map(async (peerUrl, idx) => {
        const res = await peerRequest(peerUrl, 'GET', '/containers/status', null, 8000);
        if (!res.ok || !res.data) {
          return {
            ok: false,
            peerUrl,
            fallbackNode: {
              nodeId: `peer-${idx + 1}`,
              endpoint: peerUrl,
              healthy: false,
              running: 0,
              total: 0,
              capacity: 0,
            },
          };
        }
        return { ok: true, peerUrl, data: res.data };
      })
    );

    const nodes = [...(localStatus.nodes || [])];
    const containersByKey = new Map();
    for (const c of localStatus.containers || []) {
      containersByKey.set(c.accountKey, c);
    }

    let totalCapacity = Number(localStatus.totalCapacity || 0);

    for (const pr of peerResults) {
      if (!pr.ok) {
        nodes.push(pr.fallbackNode);
        continue;
      }
      totalCapacity += Number(pr.data.totalCapacity || 0);
      for (const n of pr.data.nodes || []) {
        nodes.push(n);
      }
      for (const c of pr.data.containers || []) {
        const existing = containersByKey.get(c.accountKey);
        if (!existing || (existing.status !== 'RUNNING' && c.status === 'RUNNING')) {
          containersByKey.set(c.accountKey, c);
        }
      }
    }

    const containers = Array.from(containersByKey.values());
    const totalRunning = containers.filter((c) => c.status === 'RUNNING').length;

    return {
      mode: localStatus.mode,
      totalRunning,
      totalCapacity,
      nodes,
      containers,
    };
  };

  const allowInsecureNoAuth =
    String(process.env.ALLOW_INSECURE_NO_AUTH || '').trim().toLowerCase() === 'true';

  if (!apiKey && !allowInsecureNoAuth) {
    console.warn(
      '[fleet-orchestrator] WARNING: FLEET_API_KEY / WORKER_API_KEY is not set. Protected endpoints will reject all requests (fail-closed).'
    );
  }

  const isAuthorized = (req) => {
    if (!apiKey) return allowInsecureNoAuth;
    return safeEqual(extractBearerToken(req), apiKey);
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/health') {
        const status = await getCombinedFleetStatus();
        return sendJson(res, 200, {
          ok: true,
          service: 'alphasync-fleet-orchestrator',
          driverMode: driver.mode,
          totalRunning: status.totalRunning,
          totalCapacity: status.totalCapacity,
          peerCount: peerUrls.length,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        });
      }

      if (!isAuthorized(req)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }

      if (method === 'GET' && pathname === '/containers/status') {
        const status = await getCombinedFleetStatus();
        return sendJson(res, 200, { ok: true, ...status });
      }

      if (method === 'POST' && pathname === '/containers/provision') {
        const body = await readJsonBody(req);
        const role = String(body.role || '').toUpperCase().trim();
        const accountKey = String(body.accountKey || '').trim();
        const mt5Login = String(body.mt5Login || '').trim();
        const mt5Server = String(body.mt5Server || '').trim();
        const mt5Password = String(body.mt5Password || '');
        const syncKey = String(body.syncKey || '').trim();

        if (!['MASTER', 'COPIER'].includes(role) || !accountKey || !mt5Login || !mt5Server || !mt5Password || !syncKey) {
          return sendJson(res, 400, {
            error: 'role (MASTER|COPIER), accountKey, mt5Login, mt5Server, mt5Password, and syncKey are required.',
          });
        }
        if (role === 'MASTER' && !body.strategyId) {
          return sendJson(res, 400, { error: 'strategyId is required for MASTER containers.' });
        }

        const provisionPayload = {
          role,
          accountKey,
          mt5Login,
          mt5Server,
          mt5Password,
          syncKey,
          strategyId: body.strategyId ? String(body.strategyId) : '',
          copierUserId: body.copierUserId ? String(body.copierUserId) : '',
          signalServerUrl: body.signalServerUrl ? String(body.signalServerUrl) : '',
          startupSymbol: body.startupSymbol ? String(body.startupSymbol).trim() : '',
        };

        if (peerUrls.length === 0) {
          const provisioned = await driver.provisionContainer(provisionPayload);
          return sendJson(res, 200, provisioned);
        }

        // Multi-session / multi-node routing:
        // 1) If already owned by a peer, re-provision on that peer first.
        const localExisting = await driver.findContainer(accountKey);
        if (!localExisting) {
          for (const peerUrl of peerUrls) {
            const check = await peerRequest(
              peerUrl,
              'GET',
              `/containers/${encodeURIComponent(accountKey)}`,
              null,
              6000
            );
            if (check.ok && check.data?.container) {
              const forwarded = await peerRequest(
                peerUrl,
                'POST',
                '/containers/provision',
                provisionPayload,
                25000
              );
              if (forwarded.ok) {
                return sendJson(res, 200, forwarded.data);
              }
            }
          }
        }

        // 2) Try local session if it already owns this room or has free capacity
        const localStatus = await driver.getFleetStatus();
        let lastError = '';
        if (localExisting || localStatus.totalRunning < localStatus.totalCapacity) {
          try {
            const provisioned = await driver.provisionContainer(provisionPayload);
            return sendJson(res, 200, provisioned);
          } catch (localErr) {
            lastError =
              localErr instanceof Error ? localErr.message : 'Local session provision failed';
            console.warn(
              `[fleet-orchestrator] Local provision failed for ${accountKey} (${lastError}); checking peer sessions...`
            );
          }
        }

        // 3) Overflow to the peer session with the most free capacity
        const peerCapacities = await Promise.all(
          peerUrls.map(async (peerUrl) => {
            const st = await peerRequest(peerUrl, 'GET', '/containers/status', null, 6000);
            if (!st.ok || !st.data) {
              return { peerUrl, healthy: false, free: 0 };
            }
            const free = Math.max(
              0,
              Number(st.data.totalCapacity || 0) - Number(st.data.totalRunning || 0)
            );
            return { peerUrl, healthy: true, free };
          })
        );

        peerCapacities.sort((a, b) => b.free - a.free);
        for (const candidate of peerCapacities) {
          if (!candidate.healthy || candidate.free <= 0) continue;
          // Ensure no duplicate stopped record remains locally
          if (localExisting) {
            await driver.removeContainer(accountKey).catch(() => null);
          }
          const forwarded = await peerRequest(
            candidate.peerUrl,
            'POST',
            '/containers/provision',
            provisionPayload,
            25000
          );
          if (forwarded.ok) {
            return sendJson(res, 200, forwarded.data);
          }
          lastError = forwarded.data?.error || lastError;
        }

        return sendJson(res, 503, {
          error:
            lastError ||
            'All MT5 Windows sessions are at full capacity. Start another session worker or add a VPS node.',
        });
      }

      if (pathname.startsWith('/containers/')) {
        const accountKey = decodeURIComponent(pathname.slice('/containers/'.length)).trim();
        if (!accountKey || accountKey.includes('/')) {
          return sendJson(res, 404, { error: 'Not found' });
        }

        if (method === 'GET') {
          const found = await driver.findContainer(accountKey);
          if (found) return sendJson(res, 200, { ok: true, container: found });
          for (const peerUrl of peerUrls) {
            const peerRes = await peerRequest(
              peerUrl,
              'GET',
              `/containers/${encodeURIComponent(accountKey)}`,
              null,
              6000
            );
            if (peerRes.ok && peerRes.data?.container) {
              return sendJson(res, 200, peerRes.data);
            }
          }
          return sendJson(res, 404, { error: 'Container not found' });
        }

        if (method === 'DELETE') {
          const localRes = await driver.removeContainer(accountKey);
          let removed = Boolean(localRes?.removed);
          for (const peerUrl of peerUrls) {
            const peerRes = await peerRequest(
              peerUrl,
              'DELETE',
              `/containers/${encodeURIComponent(accountKey)}`,
              null,
              10000
            );
            if (peerRes.ok && peerRes.data?.removed) {
              removed = true;
            }
          }
          return sendJson(res, 200, { ok: true, removed });
        }
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Orchestrator error';
      return sendJson(res, 500, { error: message });
    }
  });

  async function start(port = Number(process.env.PORT || 8011), host = process.env.HOST || '0.0.0.0') {
    await new Promise((resolve) => {
      server.listen(port, host, resolve);
    });
    const addr = server.address();
    return {
      port: typeof addr === 'object' && addr ? addr.port : port,
      host,
    };
  }

  async function stop() {
    await driver.close?.();
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    server,
    driver,
    start,
    stop,
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  createOrchestratorServer()
    .then(async (srv) => {
      const { port, host } = await srv.start();
      console.log(
        `AlphaSync Fleet Orchestrator listening on http://${host}:${port} (driver=${srv.driver.mode})`
      );
      const shutdown = async () => {
        await srv.stop();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start Fleet Orchestrator:', err);
      process.exit(1);
    });
}
