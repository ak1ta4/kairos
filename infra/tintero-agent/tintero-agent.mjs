#!/usr/bin/env node
/**
 * Zero-dependency Node 24 HTTP agent for controlling local AI engines (Tintero, Strata, Ollama)
 * and quantization profiles (IQ3_XXS, Q4_K_M) on BOTH Arch Linux and Windows 11.
 */
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const IS_WIN = process.platform === 'win32';
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8086);
const TOKEN = (process.env.TINTERO_AGENT_TOKEN || '').trim();
const SERVICE_NAME = process.env.TINTERO_SERVICE_NAME || 'tintero.service';
const CLANKER_SCRIPT = path.join(os.homedir(), '.local/bin/clanker-tintero.sh');
const WIN_TINTERO_SCRIPT =
  process.env.WIN_TINTERO_SCRIPT ||
  'C:\\Users\\akita\\Documents\\Proyectos\\agente-w11\\scripts\\tintero-qwen4.ps1';
const WIN_QWEN_SCRIPT =
  process.env.WIN_QWEN_SCRIPT ||
  'C:\\Users\\akita\\Documents\\Proyectos\\agente-w11\\scripts\\qwen4.ps1';
const WIN_PROFILE_FILE = path.join(os.homedir(), '.tintero-profile');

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

async function checkUnitStateLinux(unit, scope = 'user') {
  const args =
    scope === 'user'
      ? ['--user', 'show', '-p', 'LoadState,ActiveState', '--value', unit]
      : ['show', '-p', 'LoadState,ActiveState', '--value', unit];
  const r = await runCmd('systemctl', args, 4000);
  const [loadState = 'not-found', activeState = 'inactive'] = r.stdout.split('\n').map((s) => s.trim());
  return {
    installed: loadState === 'loaded',
    active: activeState === 'active',
    state: activeState || 'inactive',
  };
}

async function checkWinProcess(names) {
  const r = await runCmd('tasklist', ['/FO', 'CSV', '/NH'], 4000);
  if (!r.ok) return false;
  const lower = r.stdout.toLowerCase();
  return names.some((n) => lower.includes(`"${n.toLowerCase()}"`));
}

async function checkWinCommand(cmd) {
  const r = await runCmd('where', [cmd], 3000);
  return r.ok && Boolean(r.stdout);
}

function readWinProfile() {
  try {
    const v = readFileSync(WIN_PROFILE_FILE, 'utf8').trim();
    return v === 'q4' ? 'q4' : 'iq3';
  } catch {
    return 'iq3';
  }
}

async function getFullStatusWindows() {
  const [tinteroProc, strataRunning, ollamaRunning, ollamaInstalled, strataInstalled] = await Promise.all([
    checkWinProcess(['tintero.exe', 'llama-server.exe']),
    checkWinProcess(['strata.exe']),
    checkWinProcess(['ollama.exe', 'ollama app.exe']),
    checkWinCommand('ollama'),
    checkWinCommand('strata'),
  ]);
  let tinteroHttpUp = false;
  try {
    const r = await fetch('http://127.0.0.1:8085/v1/models', { signal: AbortSignal.timeout(700) });
    tinteroHttpUp = r.ok;
  } catch {
    tinteroHttpUp = false;
  }
  const tinteroRunning = tinteroProc || tinteroHttpUp;
  const tinteroInstalled =
    existsSync(WIN_TINTERO_SCRIPT) || existsSync(WIN_QWEN_SCRIPT) || (await checkWinCommand('tintero'));
  const profile = readWinProfile();

  return {
    ok: true,
    os: 'windows',
    service: existsSync(WIN_TINTERO_SCRIPT) ? 'tintero-qwen4.ps1' : 'qwen4.ps1',
    active: tinteroRunning,
    state: tinteroRunning ? 'active' : 'inactive',
    profile,
    model: profile === 'q4' ? 'Qwen4-35B-A3B-Cyber-Q4_K_M.gguf' : 'Qwen4-35B-A3B-Cyber-IQ3_XXS.gguf',
    port: 8085,
    gen_tps: '0.0',
    mtp_pct: 0,
    models: [
      { id: 'iq3', label: 'IQ3_XXS', desc: 'Turbo (-Turbo) · DFlash2' },
      { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · DFlash2' },
    ],
    engines: [
      { id: 'tintero', label: 'Tintero', installed: tinteroInstalled, active: tinteroRunning },
      { id: 'strata', label: 'Strata', installed: strataInstalled, active: strataRunning },
      { id: 'ollama', label: 'Ollama', installed: ollamaInstalled, active: ollamaRunning },
    ],
  };
}

async function runWinEngineAction(engine, action) {
  if (engine === 'tintero') {
    const profile = readWinProfile();
    if (existsSync(WIN_TINTERO_SCRIPT)) {
      if (action === 'start') {
        const psArgs = [
          '-NoProfile',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          WIN_TINTERO_SCRIPT,
          'on',
          ...(profile === 'iq3' ? ['-Turbo'] : []),
        ];
        const child = spawn('powershell.exe', psArgs, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
        return {
          ok: true,
          stdout: `Iniciando tintero-qwen4.ps1 on${profile === 'iq3' ? ' -Turbo' : ''}…`,
          stderr: '',
        };
      }
      return runCmd(
        'powershell.exe',
        [
          '-NoProfile',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          WIN_TINTERO_SCRIPT,
          'off',
        ],
        15_000
      );
    }
    if (existsSync(WIN_QWEN_SCRIPT)) {
      const psAction = action === 'stop' ? 'off' : 'on';
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', WIN_QWEN_SCRIPT, psAction],
        { detached: true, stdio: 'ignore', windowsHide: true }
      );
      child.unref();
      return { ok: true, stdout: `qwen4.ps1 ${psAction}`, stderr: '' };
    }
    if (action === 'stop') {
      await runCmd('taskkill', ['/F', '/IM', 'tintero.exe'], 5000);
      return runCmd('taskkill', ['/F', '/IM', 'llama-server.exe'], 5000);
    }
    return { ok: false, stderr: `Script ${WIN_TINTERO_SCRIPT} no encontrado en Windows.` };
  }

  if (engine === 'ollama') {
    if (action === 'stop') {
      return runCmd('taskkill', ['/F', '/IM', 'ollama.exe'], 5000);
    }
    return runCmd('powershell.exe', ['-NoProfile', '-Command', 'Start-Process ollama -ArgumentList "serve" -WindowStyle Hidden'], 8000);
  }

  if (engine === 'strata') {
    if (action === 'stop') {
      return runCmd('taskkill', ['/F', '/IM', 'strata.exe'], 5000);
    }
    return { ok: false, stderr: 'Strata no está instalado todavía en Windows.' };
  }

  return { ok: false, stderr: 'Unknown engine' };
}

async function getFullStatusLinux() {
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
    checkUnitStateLinux(SERVICE_NAME, 'user'),
    checkUnitStateLinux('strata.service', 'user'),
    checkUnitStateLinux('ollama.service', 'user'),
    checkUnitStateLinux('ollama.service', 'system'),
  ]);

  const ollama = ollamaUser.installed ? ollamaUser : ollamaSys;
  const tinteroActive = clanker ? Boolean(clanker.active) : tinteroU.active;

  return {
    ok: true,
    os: 'linux',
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

async function getFullStatus() {
  return IS_WIN ? getFullStatusWindows() : getFullStatusLinux();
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
    const r = IS_WIN
      ? await runWinEngineAction('tintero', action)
      : existsSync(CLANKER_SCRIPT)
        ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
        : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, action, stderr: r.stderr || undefined });
  }

  if (req.method === 'POST' && url.pathname === '/model') {
    const body = await readJsonBody(req);
    const profile = body?.profile === 'q4' ? 'q4' : body?.profile === 'iq3' ? 'iq3' : null;
    if (!profile) return sendJson(res, 400, { error: 'profile must be iq3 or q4' });

    if (IS_WIN) {
      writeFileSync(WIN_PROFILE_FILE, profile, 'utf8');
      const st = await getFullStatus();
      return sendJson(res, 200, { ...st, ok: true, profile });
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
    if (IS_WIN) {
      const r = await runWinEngineAction(engine, action);
      const st = await getFullStatus();
      return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, error: r.ok ? undefined : r.stderr });
    }
    if (engine === 'tintero') {
      const r = existsSync(CLANKER_SCRIPT)
        ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
        : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
      const st = await getFullStatus();
      return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, stderr: r.stderr || undefined });
    }
    const unit = engine === 'strata' ? 'strata.service' : 'ollama.service';
    const check = await checkUnitStateLinux(unit, 'user');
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
  console.log(`[tintero-agent] listening on http://${HOST}:${PORT} (os=${process.platform})`);
});
