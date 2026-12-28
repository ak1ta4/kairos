#!/usr/bin/env node
/**
 * Zero-dependency Node 24 HTTP agent for controlling tintero.service via systemd user units.
 * Listens on 0.0.0.0:8086 (configurable via HOST / PORT) and requires Bearer token auth.
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8086);
const TOKEN = (process.env.TINTERO_AGENT_TOKEN || '').trim();
const SERVICE_NAME = process.env.TINTERO_SERVICE_NAME || 'tintero.service';

if (!TOKEN) {
  console.error('[tintero-agent] ERROR: TINTERO_AGENT_TOKEN is required');
  process.exit(1);
}

const tokenBuf = Buffer.from(TOKEN, 'utf8');

function isAuthorized(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return false;
  const candidate = Buffer.from(header.slice(7).trim(), 'utf8');
  if (candidate.length !== tokenBuf.length) return false;
  return timingSafeEqual(candidate, tokenBuf);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function runSystemctl(args) {
  try {
    const { stdout, stderr } = await execFileAsync('systemctl', ['--user', ...args, SERVICE_NAME], {
      timeout: 12_000,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      code: err?.code ?? 1,
      stdout: String(err?.stdout ?? '').trim(),
      stderr: String(err?.stderr ?? err?.message ?? '').trim(),
    };
  }
}

const server = http.createServer(async (req, res) => {
  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: 'Unauthorized' });
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/status') {
    const result = await runSystemctl(['is-active']);
    const active = result.ok && result.stdout === 'active';
    return sendJson(res, 200, {
      ok: true,
      service: SERVICE_NAME,
      active,
      state: result.stdout || (active ? 'active' : 'inactive'),
    });
  }

  if (req.method === 'POST' && url.pathname === '/start') {
    const result = await runSystemctl(['start']);
    return sendJson(res, result.ok ? 200 : 500, {
      ok: result.ok,
      action: 'start',
      service: SERVICE_NAME,
      stderr: result.stderr || undefined,
    });
  }

  if (req.method === 'POST' && url.pathname === '/stop') {
    const result = await runSystemctl(['stop']);
    return sendJson(res, result.ok ? 200 : 500, {
      ok: result.ok,
      action: 'stop',
      service: SERVICE_NAME,
      stderr: result.stderr || undefined,
    });
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[tintero-agent] listening on http://${HOST}:${PORT} (service=${SERVICE_NAME})`);
});
