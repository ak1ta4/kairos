#!/usr/bin/env node
/**
 * Zero-dependency Node 24 HTTP agent for controlling local AI engines
 * (Tintero, llama-server, Strata, Ollama) and quantization profiles
 * (IQ3_XXS, Q4_K_M) on BOTH Arch Linux and Windows 11.
 */
import http from 'node:http';
import net from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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

const AGENT_DATA_DIR = IS_WIN
  ? path.join(os.homedir(), 'bin', 'tintero-agent')
  : path.join(os.homedir(), '.local', 'state', 'tintero-agent');
const ACTION_LOG_FILE = path.join(AGENT_DATA_DIR, 'last-action.log');
const WIN_PROFILE_FILE = path.join(os.homedir(), '.tintero-profile');

let lastActionError = null;
let lastActionLog = '';
let lastActionAt = null;

if (!TOKEN) {
  console.error('[tintero-agent] ERROR: TINTERO_AGENT_TOKEN is required');
  process.exit(1);
}

try {
  mkdirSync(AGENT_DATA_DIR, { recursive: true });
} catch {
  // ignore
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

function logAction(line) {
  const entry = `[${new Date().toISOString()}] ${line}\n`;
  lastActionAt = new Date().toISOString();
  lastActionLog = (lastActionLog + entry).slice(-4000);
  try {
    appendFileSync(ACTION_LOG_FILE, entry, 'utf8');
  } catch {
    // ignore
  }
}

function resetActionLog(header) {
  lastActionError = null;
  lastActionAt = new Date().toISOString();
  const entry = `[${lastActionAt}] === ${header} ===\n`;
  lastActionLog = entry;
  try {
    writeFileSync(ACTION_LOG_FILE, entry, 'utf8');
  } catch {
    // ignore
  }
}

async function runCmd(cmd, args, timeout = 15_000, cwd = undefined) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      cwd,
      windowsHide: true,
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

/**
 * Auto-discover Tintero & Qwen4 paths across E:\ (AI drive) and C:\ on Windows 11.
 */
function discoverWinPaths() {
  const home = os.homedir();
  const tinteroScriptCandidates = [
    process.env.WIN_TINTERO_SCRIPT,
    path.join(home, 'Documents', 'Proyectos', 'agente-w11', 'scripts', 'tintero-qwen4.ps1'),
    'E:\\agente-w11\\scripts\\tintero-qwen4.ps1',
    'E:\\scripts\\tintero-qwen4.ps1',
    'E:\\tintero\\tintero-qwen4.ps1',
  ].filter(Boolean);

  const qwenScriptCandidates = [
    process.env.WIN_QWEN_SCRIPT,
    path.join(home, 'Documents', 'Proyectos', 'agente-w11', 'scripts', 'qwen4.ps1'),
    'E:\\agente-w11\\scripts\\qwen4.ps1',
    'E:\\scripts\\qwen4.ps1',
  ].filter(Boolean);

  const tinteroDirCandidates = [
    process.env.WIN_TINTERO_DIR,
    'E:\\tintero',
    'E:\\Tintero',
    'E:\\IA\\tintero',
    'E:\\AI\\tintero',
    'E:\\Proyectos\\tintero',
    path.join(home, 'Documents', 'Proyectos', 'tintero'),
  ].filter(Boolean);

  // Also scan top-level folders of E:\ for anything containing "tintero"
  if (IS_WIN && existsSync('E:\\')) {
    try {
      for (const entry of readdirSync('E:\\', { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.toLowerCase().includes('tintero')) {
          tinteroDirCandidates.push(path.join('E:\\', entry.name));
        }
      }
    } catch {
      // ignore
    }
  }

  const tinteroScript = tinteroScriptCandidates.find((p) => existsSync(p)) || null;
  const qwenScript = qwenScriptCandidates.find((p) => existsSync(p)) || null;

  let tinteroDir = null;
  let tinteroExe = null;
  for (const dir of [...new Set(tinteroDirCandidates)]) {
    if (!existsSync(dir)) continue;
    const exeCandidates = [
      path.join(dir, 'build', 'bin', 'Release', 'tintero.exe'),
      path.join(dir, 'build', 'bin', 'tintero.exe'),
      path.join(dir, 'build', 'Release', 'tintero.exe'),
      path.join(dir, 'bin', 'tintero.exe'),
      path.join(dir, 'tintero.exe'),
    ];
    const foundExe = exeCandidates.find((e) => existsSync(e));
    if (foundExe) {
      tinteroDir = dir;
      tinteroExe = foundExe;
      break;
    }
    if (!tinteroDir) tinteroDir = dir;
  }

  if (!tinteroExe && existsSync('E:\\tintero.exe')) {
    tinteroExe = 'E:\\tintero.exe';
    tinteroDir = 'E:\\';
  }

  const findConfig = (names) => {
    if (!tinteroDir) return null;
    for (const rel of names) {
      const p = path.join(tinteroDir, rel);
      if (existsSync(p)) return p;
    }
    return null;
  };

  const iq3Config = findConfig([
    path.join('docs', 'qwen4', 'rtx4070-12gb-iq3-dflash2.json'),
    'rtx4070-12gb-iq3-dflash2.json',
  ]);
  const q4Config = findConfig([
    path.join('docs', 'qwen4', 'rtx4070-12gb-dflash2.json'),
    'rtx4070-12gb-dflash2.json',
  ]);

  return {
    tinteroScript,
    qwenScript,
    tinteroDir,
    tinteroExe,
    iq3Config,
    q4Config,
  };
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

async function checkHttpUp(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(650) });
    return r.ok;
  } catch {
    return false;
  }
}

function checkTcpLocal(port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      s.destroy();
      resolve(v);
    };
    s.setTimeout(timeoutMs);
    s.once('connect', () => finish(true));
    s.once('timeout', () => finish(false));
    s.once('error', () => finish(false));
    s.connect(port, '127.0.0.1');
  });
}

async function getWinPortOwner(port) {
  const ps = `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::','::1') } | Select-Object -First 1; if ($c) { $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -ne 'tailscaled') { "$($c.OwningProcess):$($p.ProcessName)" } }`;
  const r = await runCmd('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], 4000);
  return r.ok && r.stdout ? r.stdout.trim() : null;
}

function cleanPsError(raw) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !l.startsWith('+') &&
        !l.startsWith('~') &&
        !l.startsWith('|') &&
        !l.startsWith('En ') &&
        !l.includes('CategoryInfo') &&
        !l.includes('FullyQualifiedErrorId')
    );
  return lines[0] || String(raw || '').trim().slice(0, 200);
}

function readWinProfile() {
  try {
    const v = readFileSync(WIN_PROFILE_FILE, 'utf8').trim();
    return v === 'q4' ? 'q4' : 'iq3';
  } catch {
    return 'iq3';
  }
}

async function fetchTinteroMetrics() {
  try {
    const r = await fetch('http://127.0.0.1:8085/metrics', { signal: AbortSignal.timeout(700) });
    if (!r.ok) return null;
    const m = await r.json();
    const live = m?.live || {};
    const hw = m?.hardware || {};
    const eng = m?.engine || {};
    const totals = m?.totals || {};
    const lastReq = Array.isArray(m?.requests) && m.requests.length > 0 ? m.requests[0] : null;
    const gb = (bytes) => (typeof bytes === 'number' && bytes > 0 ? Number((bytes / (1024 ** 3)).toFixed(1)) : null);
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(1)) : null);
    const peakDecode =
      typeof totals.peak_decode === 'number' ? num(totals.peak_decode) : num(totals.peak_decode?.tok_s);
    const avgDecode =
      totals.output_tokens > 0 && totals.decode_ms > 0
        ? num(totals.output_tokens / (totals.decode_ms / 1000))
        : null;
    const avgPrefill =
      totals.prompt_tokens > 0 && totals.prompt_ms > 0
        ? num(totals.prompt_tokens / (totals.prompt_ms / 1000))
        : null;
    const liveTokS = num(live.tok_s) || num(live.tok_s_mean) || num(hw.tok_s) || null;
    const livePrefill = num(live.prefill_tok_s_mean) || num(hw.prefill_tok_s_mean) || null;
    const specAcceptPct =
      lastReq && typeof lastReq.drafts_offered === 'number' && lastReq.drafts_offered > 0
        ? Math.round((Number(lastReq.drafts_accepted || 0) / lastReq.drafts_offered) * 100)
        : null;
    return {
      state: typeof live.state === 'string' ? live.state : 'idle',
      phase: typeof live.phase === 'string' ? live.phase : null,
      tok_s: liveTokS ?? num(lastReq?.decode_tok_s) ?? avgDecode ?? 0,
      tok_s_mean: num(live.tok_s_mean) ?? avgDecode ?? 0,
      prefill_tok_s: livePrefill ?? num(lastReq?.prefill_tok_s) ?? avgPrefill ?? 0,
      peak_decode: peakDecode,
      spec_accept_pct: specAcceptPct,
      prompt_read: typeof live.prompt_read === 'number' ? live.prompt_read : 0,
      prompt_total: typeof live.prompt_total === 'number' ? live.prompt_total : 0,
      generated: typeof live.generated === 'number' ? live.generated : 0,
      max_context: typeof eng.ctx === 'number' ? eng.ctx : typeof eng.max_context === 'number' ? eng.max_context : 131072,
      speculation: Array.isArray(eng.speculation) && eng.speculation.length ? eng.speculation.join('+') : eng.dflash ? 'DFlash2' : null,
      gpu_util: typeof hw.gpu_util === 'number' ? Math.round(hw.gpu_util) : null,
      gpu_temp: typeof hw.gpu_temp === 'number' ? Math.round(hw.gpu_temp) : null,
      gpu_power_w: typeof hw.gpu_power === 'number' ? Math.round(hw.gpu_power) : null,
      gpu_power_limit_w: typeof hw.gpu_power_limit === 'number' ? Math.round(hw.gpu_power_limit) : null,
      vram_used_gb: gb(hw.gpu_mem_used),
      vram_total_gb: gb(hw.gpu_mem_total),
      cpu_pct: num(hw.cpu),
      ram_used_gb: gb(hw.ram_used),
      ram_total_gb: gb(hw.ram_total),
      requests: typeof totals.requests === 'number' ? totals.requests : 0,
    };
  } catch {
    return null;
  }
}

async function getFullStatusWindows() {
  const paths = discoverWinPaths();
  const [
    tinteroProc,
    llamaProc,
    ollamaRunning,
    ollamaInstalled,
    tinteroHttpUp,
    tinteroTcpUp,
    llamaHttpUp,
    llamaTcpUp,
    telemetry,
  ] = await Promise.all([
    checkWinProcess(['tintero-server.exe', 'tintero.exe']),
    checkWinProcess(['llama-server.exe']),
    checkWinProcess(['ollama.exe', 'ollama app.exe']),
    checkWinCommand('ollama'),
    checkHttpUp('http://127.0.0.1:8085/v1/models'),
    checkTcpLocal(8085),
    checkHttpUp('http://127.0.0.1:8080/v1/models'),
    checkTcpLocal(8080),
    fetchTinteroMetrics(),
  ]);

  const tinteroRunning = tinteroProc || tinteroHttpUp || tinteroTcpUp || Boolean(telemetry);
  const llamaRunning = llamaProc || llamaHttpUp || llamaTcpUp;
  const tinteroInstalled = Boolean(paths.tinteroExe || paths.tinteroScript || (await checkWinCommand('tintero')));
  const llamaInstalled = Boolean(paths.qwenScript || (await checkWinCommand('llama-server')));
  const profile = readWinProfile();
  const liveTps = telemetry ? String(telemetry.tok_s || telemetry.tok_s_mean || 0) : '0.0';

  return {
    ok: true,
    os: 'windows',
    service: paths.tinteroExe
      ? path.basename(paths.tinteroExe)
      : paths.tinteroScript
        ? 'tintero-qwen4.ps1'
        : 'windows-ai',
    active: tinteroRunning,
    state: tinteroRunning ? 'active' : 'inactive',
    profile,
    model: profile === 'q4' ? 'Qwen4-35B-A3B-Cyber-Q4_K_M.gguf' : 'Qwen4-35B-A3B-Cyber-IQ3_XXS.gguf',
    port: 8085,
    gen_tps: liveTps,
    mtp_pct: 0,
    telemetry,
    last_error: lastActionError,
    last_action_at: lastActionAt,
    detected_paths: paths,
    models: [
      { id: 'iq3', label: 'IQ3_XXS', desc: 'Turbo (-Turbo) · DFlash2 · ~130 tok/s' },
      { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · DFlash2 · ~90 tok/s' },
    ],
    engines: [
      { id: 'tintero', label: 'Tintero', installed: tinteroInstalled, active: tinteroRunning },
      { id: 'llama', label: 'llama.cpp', installed: llamaInstalled, active: llamaRunning },
      { id: 'ollama', label: 'Ollama', installed: ollamaInstalled, active: ollamaRunning },
    ],
  };
}

function spawnLoggedDetached(cmd, args, opts = {}) {
  logAction(`SPAWN: ${cmd} ${args.join(' ')}${opts.cwd ? ` (cwd=${opts.cwd})` : ''}`);
  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errBuf = '';
  child.stdout?.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) logAction(`[out] ${text}`);
  });
  child.stderr?.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) {
      errBuf += text + '\n';
      logAction(`[err] ${text}`);
    }
  });
  child.on('error', (err) => {
    lastActionError = `Error lanzando ${cmd}: ${err.message}`;
    logAction(`[error] ${err.message}`);
  });
  child.on('exit', (code, signal) => {
    logAction(`[exit] code=${code} signal=${signal}`);
    if (code && code !== 0) {
      lastActionError = cleanPsError(errBuf) || `Proceso terminó con código ${code}`;
    }
  });
  return child;
}

async function runWinEngineAction(engine, action) {
  const paths = discoverWinPaths();
  resetActionLog(`engine=${engine} action=${action} paths=${JSON.stringify(paths)}`);

  if (engine === 'tintero') {
    const profile = readWinProfile();
    if (action === 'stop') {
      if (paths.tinteroScript) {
        const r = await runCmd(
          'powershell.exe',
          [
            '-NoProfile',
            '-WindowStyle',
            'Hidden',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            paths.tinteroScript,
            'off',
          ],
          12_000
        );
        logAction(`tintero-qwen4.ps1 off -> ok=${r.ok} out=${r.stdout} err=${r.stderr}`);
      }
      await runCmd('taskkill', ['/F', '/IM', 'tintero.exe'], 5000);
      await runCmd('taskkill', ['/F', '/IM', 'tintero-server.exe'], 5000);
      return { ok: true, stdout: 'Tintero detenido', stderr: '' };
    }

    // Check if another process is already occupying port 8085
    const owner8085 = await getWinPortOwner(8085);
    if (owner8085) {
      logAction(`Puerto 8085 ocupado actualmente por: ${owner8085}`);
      const [pidStr, procName = ''] = owner8085.split(':');
      if (/tintero|llama/i.test(procName) && pidStr) {
        await runCmd('taskkill', ['/F', '/PID', pidStr], 5000);
        await new Promise((r) => setTimeout(r, 800));
      } else {
        lastActionError = `Puerto 8085 ocupado por ${procName || 'otro proceso'} (PID ${pidStr}).`;
        return { ok: false, stderr: lastActionError };
      }
    }

    // START Tintero:
    // 1) If we found tintero.exe directly on E:\ (or C:\) + config JSON, launch it cleanly in background!
    const cfgFile = profile === 'q4' ? paths.q4Config : paths.iq3Config;
    if (paths.tinteroExe && cfgFile) {
      logAction(`Direct launch via tintero.exe (${paths.tinteroExe}) + config (${cfgFile})`);
      const psCmd = `$p = Start-Process -FilePath '${paths.tinteroExe.replace(/'/g, "''")}' -ArgumentList @('--config','${cfgFile.replace(/'/g, "''")}','--host','0.0.0.0','--port','8085') -WorkingDirectory '${paths.tinteroDir.replace(/'/g, "''")}' -WindowStyle Hidden -PassThru -RedirectStandardOutput '${path.join(os.tmpdir(), 'tintero-qwen4.log').replace(/'/g, "''")}' -RedirectStandardError '${path.join(os.tmpdir(), 'tintero-qwen4.err.log').replace(/'/g, "''")}'; Write-Output "PID=$($p.Id)"`;
      const r = await runCmd('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd], 10_000);
      logAction(`Start-Process result: ok=${r.ok} out=${r.stdout} err=${r.stderr}`);
      if (r.ok) {
        return { ok: true, stdout: `Tintero iniciado (${profile.toUpperCase()}) · ${r.stdout}`, stderr: '' };
      }
      lastActionError = r.stderr || 'Fallo al lanzar tintero.exe';
    }

    // 2) Run tintero-qwen4.ps1 via a temp copy that filters out tailscaled on 100.x.x.x:8085
    if (paths.tinteroScript) {
      let scriptToRun = paths.tinteroScript;
      try {
        const orig = readFileSync(paths.tinteroScript, 'utf8');
        // Exclude tailscaled's Tailscale-IP listener (100.x.x.x:8085) from any port-busy checks
        // (tintero-agent already verified 127.0.0.1:8085 is free before invoking the script)
        let patched = orig.replace(
          /Get-NetTCPConnection([^\r\n|;})]*)/gi,
          "(Get-NetTCPConnection$1 | Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::','::1') })"
        );
        patched = patched.replace(
          /throw\s+["']El puerto \$Puerto sigue ocupado tras intentar detener Tintero\.["']/gi,
          'Write-Output "Ignorando listener de Tailscale en :8085; 127.0.0.1:8085 libre."'
        );
        const tempScript = path.join(os.tmpdir(), 'tintero-qwen4-kairos.ps1');
        writeFileSync(tempScript, patched, 'utf8');
        scriptToRun = tempScript;
        logAction(`Patched temp script written to ${tempScript} (ignores tailscaled on Tailscale IP)`);
      } catch (e) {
        logAction(`Could not patch temp script, using original: ${e?.message}`);
      }
      const psArgs = [
        '-NoProfile',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptToRun,
        'on',
        ...(profile === 'iq3' ? ['-Turbo'] : []),
      ];
      spawnLoggedDetached('powershell.exe', psArgs, {
        cwd: path.dirname(paths.tinteroScript),
      });
      // Wait 1.5s to catch immediate PowerShell path errors!
      await new Promise((res) => setTimeout(res, 1500));
      if (lastActionError) {
        return { ok: false, stdout: lastActionLog, stderr: lastActionError };
      }
      return {
        ok: true,
        stdout: `Iniciando tintero-qwen4.ps1 on${profile === 'iq3' ? ' -Turbo' : ''}…`,
        stderr: '',
      };
    }

    lastActionError = 'No se encontró tintero.exe ni tintero-qwen4.ps1 en E:\\ ni en C:\\';
    return { ok: false, stderr: lastActionError };
  }

  if (engine === 'llama') {
    if (action === 'stop') {
      if (paths.qwenScript) {
        await runCmd(
          'powershell.exe',
          ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', paths.qwenScript, 'off'],
          12_000
        );
      }
      await runCmd('taskkill', ['/F', '/IM', 'llama-server.exe'], 5000);
      return { ok: true, stdout: 'llama-server detenido', stderr: '' };
    }
    if (paths.qwenScript) {
      spawnLoggedDetached(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', paths.qwenScript, 'on'],
        { cwd: path.dirname(paths.qwenScript) }
      );
      await new Promise((res) => setTimeout(res, 1500));
      if (lastActionError) return { ok: false, stdout: lastActionLog, stderr: lastActionError };
      return { ok: true, stdout: 'Iniciando llama-server (qwen4.ps1 on)…', stderr: '' };
    }
    lastActionError = 'Script qwen4.ps1 no encontrado en Windows.';
    return { ok: false, stderr: lastActionError };
  }

  if (engine === 'ollama') {
    if (action === 'stop') {
      return runCmd('taskkill', ['/F', '/IM', 'ollama.exe'], 5000);
    }
    return runCmd(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Process ollama -ArgumentList "serve" -WindowStyle Hidden'],
      8000
    );
  }

  if (engine === 'strata') {
    if (action === 'stop') {
      return runCmd('taskkill', ['/F', '/IM', 'strata.exe'], 5000);
    }
    return { ok: false, stderr: 'Strata no está instalado todavía en Windows 11.' };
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

  const [tinteroU, strataU, ollamaUser, ollamaSys, telemetry] = await Promise.all([
    checkUnitStateLinux(SERVICE_NAME, 'user'),
    checkUnitStateLinux('strata.service', 'user'),
    checkUnitStateLinux('ollama.service', 'user'),
    checkUnitStateLinux('ollama.service', 'system'),
    fetchTinteroMetrics(),
  ]);

  const ollama = ollamaUser.installed ? ollamaUser : ollamaSys;
  const tinteroActive = clanker ? Boolean(clanker.active) : tinteroU.active || Boolean(telemetry);

  return {
    ok: true,
    os: 'linux',
    service: SERVICE_NAME,
    active: tinteroActive,
    state: clanker?.state ?? tinteroU.state,
    profile: clanker?.profile ?? 'iq3',
    model: clanker?.model ?? 'Qwen4-35B-A3B-Cyber',
    port: Number(clanker?.port || 8085),
    gen_tps: telemetry ? String(telemetry.tok_s || telemetry.tok_s_mean || clanker?.gen_tps || '0.0') : (clanker?.gen_tps ?? '0.0'),
    mtp_pct: clanker?.mtp_pct ?? 0,
    telemetry,
    last_error: lastActionError,
    last_action_at: lastActionAt,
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

function readTailSafe(filePath, maxBytes = 4000) {
  try {
    if (!existsSync(filePath)) return null;
    const content = readFileSync(filePath, 'utf8');
    return content.slice(-maxBytes);
  } catch {
    return null;
  }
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

  if (req.method === 'GET' && url.pathname === '/logs') {
    const eRoot = IS_WIN && existsSync('E:\\')
      ? (() => {
          try {
            return readdirSync('E:\\').slice(0, 40);
          } catch {
            return [];
          }
        })()
      : [];
    const [owner8085, owner8080] = IS_WIN
      ? await Promise.all([getWinPortOwner(8085), getWinPortOwner(8080)])
      : [null, null];
    return sendJson(res, 200, {
      ok: true,
      os: IS_WIN ? 'windows' : 'linux',
      last_error: lastActionError,
      last_action_at: lastActionAt,
      port_8085_owner: owner8085,
      port_8080_owner: owner8080,
      action_log: readTailSafe(ACTION_LOG_FILE) || lastActionLog,
      tintero_log: IS_WIN ? readTailSafe(path.join(os.tmpdir(), 'tintero-qwen4.log')) : null,
      tintero_err_log: IS_WIN ? readTailSafe(path.join(os.tmpdir(), 'tintero-qwen4.err.log')) : null,
      detected_paths: IS_WIN ? discoverWinPaths() : { clanker: CLANKER_SCRIPT },
      e_drive_entries: eRoot,
    });
  }

  if (req.method === 'POST' && (url.pathname === '/start' || url.pathname === '/stop')) {
    const action = url.pathname.slice(1);
    const r = IS_WIN
      ? await runWinEngineAction('tintero', action)
      : existsSync(CLANKER_SCRIPT)
        ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
        : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, {
      ...st,
      ok: r.ok,
      action,
      error: r.ok ? undefined : r.stderr || lastActionError,
      stderr: r.stderr || undefined,
    });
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
    if (!['tintero', 'llama', 'strata', 'ollama'].includes(engine)) {
      return sendJson(res, 400, { error: 'engine must be tintero, llama, strata or ollama' });
    }
    if (IS_WIN) {
      const r = await runWinEngineAction(engine, action);
      const st = await getFullStatus();
      return sendJson(res, r.ok ? 200 : 500, {
        ...st,
        ok: r.ok,
        engine,
        action,
        error: r.ok ? undefined : r.stderr || lastActionError,
      });
    }
    if (engine === 'tintero') {
      const r = existsSync(CLANKER_SCRIPT)
        ? await runCmd(CLANKER_SCRIPT, [action], 15_000)
        : await runCmd('systemctl', ['--user', action, SERVICE_NAME], 15_000);
      const st = await getFullStatus();
      return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, stderr: r.stderr || undefined });
    }
    const unit = engine === 'strata' ? 'strata.service' : engine === 'llama' ? 'llama-server.service' : 'ollama.service';
    const check = await checkUnitStateLinux(unit, 'user');
    if (!check.installed) {
      return sendJson(res, 404, { error: `El motor ${engine} (${unit}) no está instalado todavía en Arch Linux.` });
    }
    const r = await runCmd('systemctl', ['--user', action, unit], 15_000);
    const st = await getFullStatus();
    return sendJson(res, r.ok ? 200 : 500, { ...st, ok: r.ok, engine, action, stderr: r.stderr || undefined });
  }

  if (req.method === 'POST' && url.pathname === '/self-update' && IS_WIN) {
    const body = await readJsonBody(req);
    const sourceUrl =
      typeof body?.url === 'string' && /^http:\/\/(192\.168\.1\.46|100\.114\.132\.124):3080\/tintero-agent\.mjs$/.test(body.url)
        ? body.url
        : 'http://192.168.1.46:3080/tintero-agent.mjs';
    try {
      const r = await fetch(sourceUrl, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) return sendJson(res, 502, { ok: false, error: `HTTP ${r.status}` });
      const code = await r.text();
      const targetFile = path.join(AGENT_DATA_DIR, 'tintero-agent.mjs');
      const launcherFile = path.join(AGENT_DATA_DIR, 'run-agent.ps1');
      writeFileSync(targetFile, code, 'utf8');
      sendJson(res, 200, { ok: true, updated: true, restarting: true });
      setTimeout(() => {
        server.close(() => {
          const child = spawn(
            'powershell.exe',
            [
              '-NoProfile',
              '-WindowStyle',
              'Hidden',
              '-Command',
              `Start-Sleep -Milliseconds 600; Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${launcherFile}"' -WindowStyle Hidden`,
            ],
            { detached: true, stdio: 'ignore', windowsHide: true }
          );
          child.unref();
          process.exit(0);
        });
      }, 200);
      return;
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'self-update failed' });
    }
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[tintero-agent] listening on http://${HOST}:${PORT} (os=${process.platform})`);
});
