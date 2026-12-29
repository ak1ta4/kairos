#!/usr/bin/env node
/**
 * Zero-dependency Node 24 HTTP agent for controlling local AI engines (Tintero, Strata, Ollama)
 * and quantization profiles (IQ3_XXS, Q4_K_M) on Arch Linux via systemd user units & clanker-tintero.sh.
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8086);
const TOKEN = (process.env.TINTERO_AGENT_TOKEN || '').trim();
const SERVICE_NAME = process.env.TINTERO_SERVICE_NAME || 'tintero.service';
const CLANKER_SCRIPT = path.join(os.homedir(), '.local/bin/clanker-tintero.sh');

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

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      if (raw.length < 16_384) raw += c.toString('utf8');
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

async function runCmd(cmd, args, timeout = 15_000) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout });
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

async function checkUnitState(unit, scope = 'user') {
  const args = scope === 'user' ? ['--user', 'show', '-p', 'LoadState,ActiveState', '--value', unit] : ['show', '-p', 'LoadState,ActiveState', '--value', unit];
  const r = await runCmd('systemctl', args, 4000);
  const [loadState = 'not-found', activeState = 'inactive'] = r.stdout.split('\n').map((s) => s.trim());
  return {
    installed: loadState === 'loaded',
    active: activeState === 'active',
    state: activeState || 'inactive',
  };
}

async function getFullStatus() {
  let clanker = null;
  if (existsSync(CLANKER_SCRIPT)) {
    const res = await runCmd(CLANKER_SCRIPT, ['status'], 6000);
    if (res.ok && res.stdout) {
      try {
        clanker = JSON.parse(res.stdout);
      } catch {
        clanker = null;
      }
    }
  }

  const [tinteroU, strataU, ollamaUser, ollamaSys] = await Promise.all([
    checkUnitState(SERVICE_NAME, 'user'),
    checkUnitState('strata.service', 'user'),
    checkUnitState('ollama.service', 'user'),
    checkUnitState('ollama.service', 'system'),
  ]);

  const ollama = ollamaUser.installed ? ollamaUser : ollamaSys;
  const tinteroActive = clanker ? Boolean(clanker.active) : tinteroU.active;

  return {
    ok: true,
    service: SERVICE_NAME,
    active: tinteroActive,
    state: clanker?.state ?? tinteroU.state,
    profile: clanker?.profile ?? 'iq3',
    model: clanker?.model ?? 'Qwen4-35B-A3B-Cyber',
    port: Number(clanker?.port || 8085),
    gen_tps: clanker?.gen_tps ?? '0.0',
    mtp_pct: clanker?.mtp_pct ?? 0,
    models: [
      { id: 'iq3', label: 'IQ3_XXS', desc: 'Rápido · ~130-167 tok/s' },
      { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · Q4' },
    ],
    engines: [
      { id: 'tintero', label: 'Tintero', installed: tinteroU.installed || Boolean(clanker?.installed), active: tinteroActive },
      { id: 'strata', label: 'Strata', installed: strataU.installed, active: strataU.active },
      { id: 'ollama', label: 'Ollama', installed: ollama.installed, active: ollama.active },
    ],
  };
}

const server = http.createServer(async (req, res) => {
  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: 'Unauthorized' });
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/status') {
    const st = await getFullStatus();
    return sendJson(res, 200, st);
  }

  if (req.method === 'POST' && (url.pathname === '/start' || url.pathname === '/stop')) {
    const action = url.pathname.slice(1);
    const r = existsSync(CLANKER_SCRIPT)
      ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
      : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, action, stderr: r.stderr || undefined });
  }

  if (req.method === 'POST' && url.pathname === '/model') {
    const body = await readJsonBody(req);
    const profile = body?.profile === 'q4' ? 'q4' : body?.profile === 'iq3' ? 'iq3' : null;
    if (!profile) {
      return sendJson(res, 400, { error: 'profile must be iq3 or q4' });
    }
    if (!existsSync(CLANKER_SCRIPT)) {
      return sendJson(res, 500, { error: 'clanker-tintero.sh not found' });
    }
    const r = await runCmd(CLANKER_SCRIPT, ['model', profile], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, profile, stderr: r.stderr || undefined });
  }

  if (req.method === 'POST' && url.pathname === '/engine') {
    const body = await readJsonBody(req);
    const engine = String(body?.engine || '');
    const action = body?.action === 'stop' ? 'stop' : 'start';
    if (!['tintero', 'strata', 'ollama'].includes(engine)) {
      return sendJson(res, 400, { error: 'engine must be tintero, strata or ollama' });
    }
    if (engine === 'tintero') {
      const r = existsSync(CLANKER_SCRIPT)
        ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
        : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
      const st = await getFullStatus();
      return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, stderr: r.stderr || undefined });
    }
    const unit = engine === 'strata' ? 'strata.service' : 'ollama.service';
    const check = await checkUnitState(unit, 'user');
    if (!check.installed) {
      return sendJson(res, 404, { error: `El motor ${engine} (${unit}) no está instalado todavía en Arch Linux.` });
    }
    const r = await runCmd('systemctl', ['--user', action, unit], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, stderr: r.stderr || undefined });
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[tintero-agent] listening on http://${HOST}:${PORT} (service=${SERVICE_NAME})`);
});
