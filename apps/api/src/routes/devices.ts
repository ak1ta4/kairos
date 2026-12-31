import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import { Client as SshClient } from 'ssh2';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import type { DeviceSummary, TerminalExecResponse } from '@kairos/shared';
import {
  getClientIp,
  hashToken,
  LoginRateLimiter,
  requireAdmin,
  requireAuth,
  verifyPassword,
  type AppEnv,
} from '../auth.js';
import { toTerminalSnippet, type UserRow } from '../db.js';
import { verifyTotpWithStep } from '../totp.js';
import {
  checkTcpReachable,
  checkTinteroStatus,
  sendMagicPacket,
  type ControlConfig,
} from './control.js';
import { rebootHost, resolveHostActionsSocketPath } from '../host-actions.js';

const TERMINAL_TTL_MS = 15 * 60 * 1000; // 15 minutes sliding idle TTL
const MAX_OUTPUT_BYTES = 32 * 1024; // 32 KB

const powerActionSchema = z.object({
  action: z.enum(['wake', 'tintero_start', 'tintero_stop', 'reboot']),
});

interface TailscalePeerInfo {
  online: boolean;
  ip: string | null;
  os: string | null;
  lastSeen: string | null;
}

function readTailscalePeers(): Promise<Map<string, TailscalePeerInfo>> {
  return new Promise((resolve) => {
    execFile(
      'tailscale',
      ['status', '--json'],
      { timeout: 1200, maxBuffer: 512 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        const map = new Map<string, TailscalePeerInfo>();
        if (err || !stdout) {
          resolve(map);
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            Self?: { HostName?: string; TailscaleIPs?: string[]; OS?: string; Online?: boolean };
            Peer?: Record<
              string,
              {
                HostName?: string;
                TailscaleIPs?: string[];
                OS?: string;
                Online?: boolean;
                LastSeen?: string;
              }
            >;
          };
          if (parsed.Self?.HostName) {
            map.set(parsed.Self.HostName.toLowerCase(), {
              online: parsed.Self.Online !== false,
              ip: parsed.Self.TailscaleIPs?.[0] ?? null,
              os: parsed.Self.OS ?? null,
              lastSeen: null,
            });
          }
          if (parsed.Peer) {
            for (const peer of Object.values(parsed.Peer)) {
              if (!peer?.HostName) continue;
              map.set(peer.HostName.toLowerCase(), {
                online: Boolean(peer.Online),
                ip: peer.TailscaleIPs?.[0] ?? null,
                os: peer.OS ?? null,
                lastSeen: peer.LastSeen ?? null,
              });
            }
          }
        } catch {
          // ignore malformed output
        }
        resolve(map);
      }
    );
  });
}

const terminalUnlockSchema = z.object({
  device_id: z.string().trim().min(1).max(64).optional(),
  ssh_username: z.string().trim().min(1).max(64).optional(),
  ssh_password: z.string().min(1).max(256).optional(),
  ssh_totp: z.string().trim().length(6).optional(),
  username: z.string().trim().min(1).max(64).optional(),
  totp_code: z.string().trim().length(6).optional(),
  password: z.string().min(1).max(128).optional(),
});

const terminalExecSchema = z.object({
  command: z.string().trim().min(1).max(500),
});

const createSnippetSchema = z.object({
  device_id: z.string().trim().min(1).max(64).default('homelab'),
  name: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(500),
});

interface TerminalSession {
  userId: number;
  expiresAt: number;
  ssh?: {
    deviceId: string;
    host: string;
    port: number;
    username: string;
    client: SshClient;
    alive: boolean;
  };
}

type SshConnectResult =
  | { ok: true; client: SshClient; usedPamTotp: boolean }
  | { ok: false; needsTotp: true; prompt: string }
  | { ok: false; needsTotp?: false; error: string };

function loadKairosSshPrivateKey(): Buffer | undefined {
  const keyPath = (process.env.KAIROS_SSH_KEY_PATH || '/srv/datos/kairos/ssh_ed25519').trim();
  try {
    return readFileSync(keyPath);
  } catch {
    return undefined;
  }
}

function connectSshInteractive(
  host: string,
  port: number,
  username: string,
  password: string | undefined,
  sshTotp?: string,
  privateKey?: Buffer,
  timeoutMs = 8000
): Promise<SshConnectResult> {
  return new Promise((resolve) => {
    const conn = new SshClient();
    let settled = false;
    let usedPamTotp = false;
    let neededTotpPrompt: string | null = null;

    const finish = (result: SshConnectResult) => {
      if (settled) return;
      settled = true;
      if (!result.ok) {
        try {
          conn.end();
        } catch {
          // ignore
        }
      }
      resolve(result);
    };

    conn.on('ready', () => finish({ ok: true, client: conn, usedPamTotp }));
    conn.on('error', (err) => {
      if (neededTotpPrompt) {
        finish({ ok: false, needsTotp: true, prompt: neededTotpPrompt });
        return;
      }
      finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
    conn.on('close', () => {
      if (!settled) {
        if (neededTotpPrompt) {
          finish({ ok: false, needsTotp: true, prompt: neededTotpPrompt });
        } else {
          finish({ ok: false, error: 'Conexión SSH cerrada por el servidor' });
        }
      }
    });
    conn.on('keyboard-interactive', (_name, _instructions, _lang, prompts, respond) => {
      const answers: string[] = [];
      for (const p of prompts) {
        const txt = p.prompt || '';
        if (/verification|authenticator|otp|code|c[oó]digo|token|2fa/i.test(txt)) {
          if (!sshTotp) {
            neededTotpPrompt = txt.trim() || 'Código de verificación SSH (2FA)';
            respond([]);
            try {
              conn.end();
            } catch {
              // ignore
            }
            return;
          }
          usedPamTotp = true;
          answers.push(sshTotp);
        } else if (/pass|contrase/i.test(txt)) {
          answers.push(password ?? '');
        } else {
          answers.push(sshTotp ?? password ?? '');
        }
      }
      respond(answers);
    });

    conn.connect({
      host,
      port,
      username,
      ...(privateKey ? { privateKey } : {}),
      ...(password ? { password } : {}),
      tryKeyboard: true,
      readyTimeout: timeoutMs,
      keepaliveInterval: 25_000,
      keepaliveCountMax: 4,
      algorithms: {
        serverHostKey: [
          'ssh-ed25519',
          'ecdsa-sha2-nistp256',
          'ecdsa-sha2-nistp384',
          'ecdsa-sha2-nistp521',
          'rsa-sha2-512',
          'rsa-sha2-256',
        ],
      },
    });
  });
}

function execOnSshClient(
  conn: SshClient,
  command: string,
  timeoutMs = 15_000
): Promise<TerminalExecResponse> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      resolve({
        ok: false,
        stdout: truncateUtf8(stdout),
        stderr: truncateUtf8(stderr || 'Comando interrumpido por timeout (15s)'),
        exit_code: 124,
        duration_ms: Date.now() - startedAt,
      });
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        finished = true;
        resolve({
          ok: false,
          stdout: '',
          stderr: err.message,
          exit_code: 1,
          duration_ms: Date.now() - startedAt,
        });
        return;
      }
      stream.on('data', (chunk: Buffer) => {
        if (Buffer.byteLength(stdout) < MAX_OUTPUT_BYTES + 4096) {
          stdout += chunk.toString('utf8');
        }
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        if (Buffer.byteLength(stderr) < MAX_OUTPUT_BYTES + 4096) {
          stderr += chunk.toString('utf8');
        }
      });
      stream.on('close', (code: number | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        const exitCode = typeof code === 'number' ? code : 0;
        resolve({
          ok: exitCode === 0,
          stdout: truncateUtf8(stdout),
          stderr: truncateUtf8(stderr),
          exit_code: exitCode,
          duration_ms: Date.now() - startedAt,
        });
      });
    });
  });
}

const DEFAULT_SNIPPETS: Array<{ device_id: string; name: string; command: string }> = [
  {
    device_id: 'homelab',
    name: 'Docker activos',
    command: 'docker ps --format "table {{.Names}}\t{{.Status}}"',
  },
  {
    device_id: 'homelab',
    name: 'GPU nvidia-smi',
    command: 'nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total --format=csv,noheader',
  },
  {
    device_id: 'homelab',
    name: 'Espacio discos',
    command: 'df -h -x tmpfs -x devtmpfs',
  },
  {
    device_id: 'homelab',
    name: 'Memoria RAM',
    command: 'free -h',
  },
  {
    device_id: 'homelab',
    name: 'Uptime y carga',
    command: 'uptime',
  },
];

function redactSecrets(command: string): string {
  return command
    .replace(/(token|password|passwd|secret|api[_-]?key)\s*([=:])\s*([^\s'"]+|'[^']*'|"[^"]*")/gi, '$1$2[REDACTED]')
    .slice(0, 200);
}

function truncateUtf8(str: string, maxBytes = MAX_OUTPUT_BYTES): string {
  const buf = Buffer.from(str, 'utf8');
  if (buf.length <= maxBytes) return str;
  return `${buf.subarray(0, maxBytes).toString('utf8')}\n… [truncado a 32 KB]`;
}

function runShellCommand(
  file: string,
  args: string[],
  timeoutMs = 15_000
): Promise<TerminalExecResponse> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 64 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const duration_ms = Date.now() - startedAt;
        const out = truncateUtf8(stdout ?? '');
        const errText = truncateUtf8(stderr ?? '');
        if (!error) {
          resolve({ ok: true, stdout: out, stderr: errText, exit_code: 0, duration_ms });
          return;
        }
        const errObj = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        const exitCode = typeof errObj.code === 'number' ? errObj.code : 1;
        const fallbackErr = errObj.killed
          ? 'Comando interrumpido por timeout (15s)'
          : error.message;
        resolve({
          ok: false,
          stdout: out,
          stderr: errText || fallbackErr,
          exit_code: exitCode,
          duration_ms,
        });
      }
    );
  });
}

function asNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function seedDefaultSnippetsIfEmpty(db: DatabaseSync, userId: number): void {
  const countRow = db
    .prepare('SELECT COUNT(*) AS count FROM terminal_snippets WHERE user_id = ?')
    .get(userId) as { count: number } | undefined;
  if (countRow && Number(countRow.count) > 0) return;

  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO terminal_snippets (user_id, device_id, name, command, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const s of DEFAULT_SNIPPETS) {
    stmt.run(userId, s.device_id, s.name, s.command, now);
  }
}

const sharedTerminalSessions = new Map<string, TerminalSession>();

function pruneSharedTerminalSessions(now: number) {
  for (const [k, sess] of sharedTerminalSessions) {
    if (sess.expiresAt <= now) {
      if (sess.ssh) {
        try {
          sess.ssh.client.end();
        } catch {
          // ignore
        }
      }
      sharedTerminalSessions.delete(k);
    }
  }
}

export function attachTerminalWs(server: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const rawUrl = req.url || '';
    if (!rawUrl.startsWith('/api/devices/terminal/ws')) {
      return;
    }

    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const queryToken = (parsedUrl.searchParams.get('token') || '').trim();
    const queryDevice = (parsedUrl.searchParams.get('device') || 'homelab').trim();
    const queryCols = Math.max(20, Math.min(300, Number(parsedUrl.searchParams.get('cols')) || 80));
    const queryRows = Math.max(8, Math.min(120, Number(parsedUrl.searchParams.get('rows')) || 24));

    wss.handleUpgrade(req, socket, head, (ws) => {
      let authenticated = false;
      let streamRef: { write: (d: string) => void; setWindow: (r: number, c: number, h: number, w: number) => void; end: () => void } | null = null;
      let activeSession: TerminalSession | null = null;

      const startShell = (token: string, deviceId: string, cols: number, rows: number) => {
        const nowMs = Date.now();
        pruneSharedTerminalSessions(nowMs);
        const session = token ? sharedTerminalSessions.get(hashToken(token)) : undefined;

        if (!session || session.expiresAt <= nowMs || !session.ssh || !session.ssh.alive) {
          ws.send(JSON.stringify({ type: 'error', message: 'Sesión terminal no autorizada o expirada' }));
          ws.close(4001, 'Unauthorized');
          return;
        }
        if (session.ssh.deviceId !== deviceId) {
          ws.send(JSON.stringify({ type: 'error', message: 'Dispositivo no autorizado para esta sesión' }));
          ws.close(4003, 'Forbidden');
          return;
        }

        authenticated = true;
        activeSession = session;
        session.expiresAt = Date.now() + TERMINAL_TTL_MS;
        const sshClient = session.ssh.client;

        sshClient.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
          if (err) {
            ws.send(JSON.stringify({ type: 'error', message: err.message }));
            ws.close();
            return;
          }
          streamRef = stream;

          ws.send(
            JSON.stringify({
              type: 'ready',
              user: session.ssh!.username,
              device: session.ssh!.deviceId,
            })
          );

          stream.on('data', (chunk: Buffer) => {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
            }
          });

          stream.stderr?.on('data', (chunk: Buffer) => {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
            }
          });

          stream.on('close', () => {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'exit' }));
              ws.close();
            }
          });
        });
      };

      // Strict 5s handshake timeout if token wasn't provided in first message
      const authTimeout = setTimeout(() => {
        if (!authenticated && ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Tiempo de autenticación agotado' }));
          ws.close(4001, 'Auth timeout');
        }
      }, 5000);

      if (queryToken) {
        clearTimeout(authTimeout);
        startShell(queryToken, queryDevice, queryCols, queryRows);
      }

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as {
            type?: string;
            token?: string;
            device?: string;
            data?: string;
            cols?: number;
            rows?: number;
          };

          if (!authenticated) {
            if (msg.type === 'auth' && typeof msg.token === 'string') {
              clearTimeout(authTimeout);
              const dev = typeof msg.device === 'string' && msg.device.trim() ? msg.device.trim() : queryDevice;
              const cCols = Math.max(20, Math.min(300, Number(msg.cols) || queryCols));
              const cRows = Math.max(8, Math.min(120, Number(msg.rows) || queryRows));
              startShell(msg.token.trim(), dev, cCols, cRows);
            } else {
              ws.send(JSON.stringify({ type: 'error', message: 'Handshake auth requerido' }));
              ws.close(4001, 'Auth required');
            }
            return;
          }

          if (activeSession) {
            activeSession.expiresAt = Date.now() + TERMINAL_TTL_MS;
          }
          if (!streamRef) return;

          if (msg.type === 'input' && typeof msg.data === 'string') {
            streamRef.write(msg.data);
          } else if (msg.type === 'resize') {
            const nextCols = Math.max(20, Math.min(300, Number(msg.cols) || queryCols));
            const nextRows = Math.max(8, Math.min(120, Number(msg.rows) || queryRows));
            streamRef.setWindow(nextRows, nextCols, 0, 0);
          }
        } catch {
          if (authenticated && streamRef) {
            streamRef.write(raw.toString('utf8'));
          }
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        try {
          streamRef?.end();
        } catch {
          // ignore
        }
      });
    });
  });
}

export function createDevicesRoutes(
  db: DatabaseSync,
  config: ControlConfig = {},
  rateLimiter = new LoginRateLimiter()
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const terminalSessions = sharedTerminalSessions;
  let devicesCache: { expiresAt: number; payload: { devices: DeviceSummary[] } } | null = null;

  const pruneTerminalSessions = pruneSharedTerminalSessions;

  app.use('*', requireAuth(db, ['full']), requireAdmin());

  app.get('/', async (c) => {
    const forceRefresh = c.req.query('refresh') === '1';
    if (
      !forceRefresh &&
      process.env.NODE_ENV !== 'test' &&
      devicesCache &&
      devicesCache.expiresAt > Date.now()
    ) {
      return c.json(devicesCache.payload);
    }

    const nowIso = new Date().toISOString();
    const mac = config.wolMac ?? process.env.WOL_MAC ?? process.env.WOL_TARGET_MAC ?? '';
    const pcHost = (config.wolCheckHost ?? process.env.WOL_CHECK_HOST ?? '').trim();
    const pcPort = config.wolCheckPort ?? Number(process.env.WOL_CHECK_PORT || 22);
    const snapshotPath =
      config.homelabSnapshotPath ??
      process.env.HOMELAB_SNAPSHOT_PATH ??
      '/var/lib/homelab-estado/snapshot.json';
    const checkTcp = config.checkTcpImpl ?? checkTcpReachable;

    // 1. Homelab telemetry from snapshot.json
    let snapshot: Record<string, unknown> | null = null;
    try {
      const raw = readFileSync(snapshotPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        snapshot = parsed as Record<string, unknown>;
      }
    } catch {
      snapshot = null;
    }

    const hostObj = (snapshot?.host ?? {}) as Record<string, unknown>;
    const memObj = (snapshot?.memoria ?? {}) as Record<string, unknown>;
    const gpuObj = (snapshot?.gpu ?? {}) as Record<string, unknown>;
    const dockerObj = (snapshot?.docker ?? {}) as Record<string, unknown>;
    const discosArr = Array.isArray(snapshot?.discos)
      ? (snapshot.discos as Array<Record<string, unknown>>)
      : [];
    const rootDisk = discosArr.find((d) => d.punto === '/') ?? discosArr[0];
    const loadArr = Array.isArray(hostObj.load_avg) ? hostObj.load_avg : [];

    // Run Tailscale, LAN port probes, and Tintero check in parallel with tight timeouts (<250ms total)
    const [tsPeers, sshReachable, smbReachable, moonlightReachable, tintero] = await Promise.all([
      readTailscalePeers(),
      pcHost ? checkTcp(pcHost, pcPort, 180) : Promise.resolve(false),
      pcHost ? checkTcp(pcHost, 445, 180) : Promise.resolve(false),
      pcHost ? checkTcp(pcHost, 47989, 180) : Promise.resolve(false),
      Promise.race([
        checkTinteroStatus(config),
        new Promise<{ running: boolean; models: string[] }>((resolve) =>
          setTimeout(() => resolve({ running: false, models: [] }), 250)
        ),
      ]),
    ]);

    const homelabTs = tsPeers.get('homelab');
    const archTs = tsPeers.get('archlinux');
    const winTs = tsPeers.get('akita-pc');
    const ipadTs = tsPeers.get('ipad148') ?? tsPeers.get('ipad-air-m2');

    const homelabRamUsed = asNumber(memObj.ram_usada_mib);
    const homelabRamTotal = asNumber(memObj.ram_total_mib);
    const homelabDiskUsed = asNumber(rootDisk?.usado_gb);
    const homelabDiskTotal = asNumber(rootDisk?.total_gb);
    const homelabGpuTemp = asNumber(gpuObj.temp_c);
    const homelabDockerRun = asNumber(dockerObj.running);
    const homelabDockerTot = asNumber(dockerObj.total);

    const homelabDevice: DeviceSummary = {
      id: 'homelab',
      name: 'Homelab',
      subtitle: 'HP Victus · Debian · RTX 3050',
      os: 'Debian GNU/Linux',
      gpu: 'NVIDIA RTX 3050 (4 GB)',
      role: 'server',
      status: 'online',
      host: process.env.HOMELAB_HOST || '192.168.1.46',
      tailscale_ip: homelabTs?.ip ?? '100.114.132.124',
      uptime_sec: asNumber(hostObj.uptime_sec ?? hostObj.uptime_segundos),
      cpu_load: asNumber(loadArr[0]),
      ram_used_mib: homelabRamUsed,
      ram_total_mib: homelabRamTotal,
      disk_pct: asNumber(rootDisk?.pct),
      gpu_temp_c: homelabGpuTemp,
      gpu_util_pct: asNumber(gpuObj.uso_pct),
      vram_used_mib: asNumber(gpuObj.vram_usada_mib),
      vram_total_mib: asNumber(gpuObj.vram_total_mib),
      docker_running: homelabDockerRun,
      docker_total: homelabDockerTot,
      tintero_running: null,
      tintero_models: [],
      moonlight_url: null,
      can_wol: false,
      can_terminal: true,
      can_reboot: true,
      cpu_label:
        loadArr.length > 0
          ? `Load ${loadArr.slice(0, 3).map((n) => Number(n).toFixed(2)).join(' · ')}`
          : 'Debian 24/7',
      ram_label:
        homelabRamUsed != null && homelabRamTotal != null
          ? `${(homelabRamUsed / 1024).toFixed(1)} / ${(homelabRamTotal / 1024).toFixed(1)} GB`
          : null,
      disk_label:
        homelabDiskUsed != null && homelabDiskTotal != null
          ? `${homelabDiskUsed.toFixed(0)} / ${homelabDiskTotal.toFixed(0)} GB (${asNumber(rootDisk?.pct)?.toFixed(0) ?? '0'}%)`
          : asNumber(rootDisk?.pct) != null
            ? `${asNumber(rootDisk?.pct)?.toFixed(1)}% usado`
            : null,
      gpu_label: `RTX 3050 Laptop 4 GB${homelabGpuTemp != null ? ` · ${homelabGpuTemp}°C` : ''}`,
      network_label: `LAN 192.168.1.46 · TS ${homelabTs?.ip ?? '100.114.132.124'}${
        homelabDockerRun != null && homelabDockerTot != null
          ? ` · Docker ${homelabDockerRun}/${homelabDockerTot}`
          : ''
      }`,
      checked_at: nowIso,
    };

    // 2. PC Principal status (Dual-boot auto-detect: Arch Linux vs Windows 11) + Tintero + Moonlight
    const winPortReachable = smbReachable || moonlightReachable;
    const isWinOnline = Boolean(winTs?.online) || (!sshReachable && winPortReachable);
    const isArchOnline = sshReachable || Boolean(archTs?.online);

    let pcStatus: 'online' | 'offline' | 'unknown' = 'offline';
    if (isArchOnline || isWinOnline) {
      pcStatus = 'online';
    } else if (!pcHost && !archTs && !winTs) {
      pcStatus = 'unknown';
    }

    const activeOs = isWinOnline && !isArchOnline
      ? 'Windows 11'
      : isArchOnline
        ? 'Arch Linux'
        : 'Dual-boot (Arch / W11)';
    const activeTsIp =
      isWinOnline && !isArchOnline
        ? (winTs?.ip ?? '100.126.21.119')
        : (archTs?.ip ?? '100.79.156.27');

    const moonlightUrl = process.env.PC_MOONLIGHT_URL || (pcHost ? `moonlight://${pcHost}` : 'moonlight://');
    const pcCpuSpec =
      (process.env.PC_CPU_SPEC || '').trim() ||
      (activeOs === 'Windows 11'
        ? 'Windows 11 · Dual-boot Arch'
        : activeOs === 'Arch Linux'
          ? 'Arch Linux · Dual-boot W11'
          : 'Dual-boot Arch / Windows 11');
    const pcRamSpec = (process.env.PC_RAM_SPEC || '32 GB DDR5').trim();
    const pcDiskSpec = (process.env.PC_DISK_SPEC || 'NVMe · Syncthing activo').trim();
    const pcGpuSpec = (process.env.PC_GPU_SPEC || 'NVIDIA RTX 4070 (12 GB)').trim();

    const pcDevice: DeviceSummary = {
      id: 'pc-principal',
      name: 'PC Principal',
      subtitle: `Fractal North · ${activeOs} · RTX 4070`,
      os: activeOs,
      gpu: pcGpuSpec,
      role: 'workstation',
      status: pcStatus,
      host: pcHost || activeTsIp,
      tailscale_ip: activeTsIp,
      uptime_sec: null,
      cpu_load: null,
      ram_used_mib: null,
      ram_total_mib: null,
      disk_pct: null,
      gpu_temp_c: null,
      gpu_util_pct: null,
      docker_running: null,
      docker_total: null,
      tintero_running: tintero.running,
      tintero_models: tintero.models,
      moonlight_url: moonlightUrl,
      can_wol: Boolean(mac),
      can_terminal: true,
      can_reboot: false,
      cpu_label: pcStatus === 'online' ? `${pcCpuSpec} · Activo` : `${pcCpuSpec} · En suspensión`,
      ram_label: pcRamSpec,
      disk_label: pcDiskSpec,
      gpu_label: tintero.running
        ? `${pcGpuSpec.replace(/^NVIDIA\s+/i, '')} · Tintero :8085 (${tintero.models[0] ?? 'activo'})`
        : `${pcGpuSpec.replace(/^NVIDIA\s+/i, '')} · Tintero en espera`,
      network_label: `${pcHost ? `LAN ${pcHost} · ` : ''}TS ${activeTsIp}`,
      checked_at: nowIso,
    };

    // 3. iPad Air 11" M2 (Tailscale peer ipad148)
    const ipadIp = ipadTs?.ip ?? '100.68.127.102';
    const ipadOnline = Boolean(ipadTs?.online);
    const ipadDevice: DeviceSummary = {
      id: 'ipad-air-m2',
      name: 'iPad Air 11" M2',
      subtitle: 'Apple M2 · iPadOS · Tailscale',
      os: 'iPadOS',
      gpu: 'Apple M2 (9-core GPU)',
      role: 'tablet',
      status: ipadOnline ? 'online' : 'offline',
      host: ipadIp,
      tailscale_ip: ipadIp,
      uptime_sec: null,
      cpu_load: null,
      ram_used_mib: null,
      ram_total_mib: null,
      disk_pct: null,
      gpu_temp_c: null,
      gpu_util_pct: null,
      docker_running: null,
      docker_total: null,
      tintero_running: null,
      tintero_models: [],
      moonlight_url: null,
      can_wol: false,
      can_terminal: false,
      can_reboot: false,
      cpu_label: 'Apple M2 · CPU 8 núcleos',
      ram_label: '8 GB memoria unificada',
      disk_label: 'Pantalla 11" Liquid Retina',
      gpu_label: 'Apple M2 · GPU 9 núcleos',
      network_label: `Tailscale · ${ipadIp}`,
      checked_at: nowIso,
    };

    const payload = { devices: [homelabDevice, pcDevice, ipadDevice] };
    devicesCache = { expiresAt: Date.now() + 4000, payload };
    return c.json(payload);
  });

  app.post('/:id/power', async (c) => {
    const auth = c.get('auth');
    const deviceId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = powerActionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid power action', details: parsed.error.flatten() }, 400);
    }

    const { action } = parsed.data;
    const now = new Date().toISOString();

    if (action === 'reboot') {
      if (deviceId !== 'homelab') {
        return c.json({ error: `Reboot is only supported on 'homelab'` }, 400);
      }
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'device:reboot', ?, 'scheduled', ?)`
      ).run(auth.user.id, deviceId, now);

      if (process.env.NODE_ENV !== 'test') {
        setTimeout(() => {
          const actionsSocket = resolveHostActionsSocketPath(config.actionsSocketPath);
          if (actionsSocket) {
            void rebootHost(actionsSocket).catch(() => {});
          } else {
            execFile('sudo', ['-n', 'systemctl', 'reboot'], { timeout: 5000 }, () => {});
          }
        }, 800);
      }
      return c.json({
        ok: true,
        action: 'reboot',
        device_id: deviceId,
        message: 'Reinicio del Homelab programado. Volverá en ~45 segundos.',
      });
    }

    if (deviceId !== 'pc-principal') {
      return c.json({ error: `Power actions are not supported for device '${deviceId}'` }, 400);
    }

    if (action === 'wake') {
      const mac = config.wolMac ?? process.env.WOL_MAC ?? process.env.WOL_TARGET_MAC ?? '';
      const broadcastIp = config.wolBroadcastIp ?? process.env.WOL_BROADCAST_IP ?? '255.255.255.255';
      const port = config.wolPort ?? Number(process.env.WOL_PORT || 9);
      const sender = config.sendMagicPacketImpl ?? sendMagicPacket;

      if (!mac) {
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, 'device:wake', ?, 'error: WOL_MAC not configured', ?)`
        ).run(auth.user.id, deviceId, now);
        return c.json({ error: 'WOL_MAC is not configured' }, 400);
      }

      try {
        await sender(mac, broadcastIp, port);
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, 'device:wake', ?, 'sent', ?)`
        ).run(auth.user.id, `${deviceId}@${mac}`, now);
        return c.json({ ok: true, action, device_id: deviceId, status: 'sent' });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'WoL failed';
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, 'device:wake', ?, ?, ?)`
        ).run(auth.user.id, `${deviceId}@${mac}`, `error: ${detail}`, now);
        return c.json({ error: 'Failed to send Wake-on-LAN packet', detail }, 500);
      }
    }

    // tintero_start / tintero_stop
    const tinteroAction = action === 'tintero_start' ? 'start' : 'stop';
    const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
    const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
    if (!agentUrl || !agentToken) {
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, ?, ?, 'error: TINTERO_AGENT not configured', ?)`
      ).run(auth.user.id, `device:${action}`, deviceId, now);
      return c.json({ error: 'TINTERO_AGENT_URL o TINTERO_AGENT_TOKEN no configurados' }, 400);
    }

    try {
      const res = await fetch(`${agentUrl.replace(/\/+$/, '')}/${tinteroAction}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(auth.user.id, `device:${action}`, deviceId, `error: HTTP ${res.status}`, now);
        return c.json({ ok: false, error: `Tintero agent HTTP ${res.status}`, detail: data }, 502);
      }
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, ?, ?, 'ok', ?)`
      ).run(auth.user.id, `device:${action}`, deviceId, now);
      return c.json({ ok: true, action, device_id: deviceId, agent: data });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Agent unreachable';
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(auth.user.id, `device:${action}`, deviceId, `error: ${detail}`, now);
      return c.json({ error: 'Agente Tintero no accesible', detail }, 502);
    }
  });

  app.post('/terminal/unlock', async (c) => {
    const auth = c.get('auth');
    const ip = getClientIp(c);
    const rateKey = `terminal:${auth.user.username}`;
    const limit = rateLimiter.check(ip, rateKey);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'Too many unlock attempts', retry_after_sec: limit.retryAfterSec }, 429);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = terminalUnlockSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid unlock payload', details: parsed.error.flatten() }, 400);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(auth.user.id) as UserRow | undefined;
    if (!userRow || !userRow.active) {
      return c.json({ error: 'User not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    let totpVerified = false;
    let totpRecommended = false;
    let sshConfig: TerminalSession['ssh'] | undefined;

    const isSshMode = Boolean(
      parsed.data.ssh_username && (parsed.data.ssh_password || parsed.data.ssh_totp || parsed.data.totp_code)
    );

    if (isSshMode) {
      const targetDevice = parsed.data.device_id || 'homelab';
      const sshHost =
        targetDevice === 'homelab'
          ? '127.0.0.1'
          : (config.wolCheckHost ?? process.env.WOL_CHECK_HOST ?? '192.168.1.38').trim();
      const sshPort =
        targetDevice === 'homelab'
          ? 22
          : config.wolCheckPort ?? Number(process.env.WOL_CHECK_PORT || 22);
      const sshUser = parsed.data.ssh_username!;
      const sshPass = parsed.data.ssh_password;
      const sshTotp = parsed.data.ssh_totp || parsed.data.totp_code;
      const privateKey = loadKairosSshPrivateKey();

      const sshRes = await connectSshInteractive(
        sshHost,
        sshPort,
        sshUser,
        sshPass,
        sshTotp,
        privateKey
      );
      if (!sshRes.ok) {
        if (sshRes.needsTotp) {
          return c.json({
            step: 'ssh_totp_required',
            totp_required: true,
            ssh_totp_required: true,
            message: `${targetDevice} solicita código 2FA SSH (${sshRes.prompt}).`,
          });
        }
        rateLimiter.recordFailure(ip, rateKey);
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, 'terminal_unlock', ?, 'error:ssh_auth_failed', ?)`
        ).run(auth.user.id, `${sshUser}@${targetDevice}`, nowIso);
        return c.json(
          { error: `Credenciales SSH incorrectas para ${sshUser}@${targetDevice}` },
          401
        );
      }

      const client = sshRes.client;
      const liveSsh: NonNullable<TerminalSession['ssh']> = {
        deviceId: targetDevice,
        host: sshHost,
        port: sshPort,
        username: sshUser,
        client,
        alive: true,
      };
      client.on('close', () => {
        liveSsh.alive = false;
      });
      client.on('error', () => {
        liveSsh.alive = false;
      });

      // If PAM SSH already verified its own TOTP, don't double-prompt Kairos TOTP
      if (sshRes.usedPamTotp) {
        totpVerified = true;
        sshConfig = liveSsh;
      } else if (userRow.totp_enabled === 1) {
        if (!parsed.data.totp_code) {
          try {
            client.end();
          } catch {
            // ignore
          }
          return c.json({
            step: 'totp_required',
            totp_required: true,
            message: `SSH verificado (${sshUser}@${targetDevice}). Introduce tu código TOTP de 6 dígitos.`,
          });
        }
        if (!userRow.totp_secret) {
          try {
            client.end();
          } catch {
            // ignore
          }
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Invalid TOTP code', totp_required: true }, 401);
        }
        const totpResult = verifyTotpWithStep(
          userRow.totp_secret,
          parsed.data.totp_code,
          userRow.totp_last_step
        );
        if (!totpResult.valid) {
          try {
            client.end();
          } catch {
            // ignore
          }
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Código TOTP incorrecto o ya usado', totp_required: true }, 401);
        }
        db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(
          totpResult.step ?? null,
          auth.user.id
        );
        totpVerified = true;
        sshConfig = liveSsh;
      } else {
        totpRecommended = true;
        sshConfig = liveSsh;
      }
    } else {
      // Legacy Kairos password/TOTP unlock (kept for tests & fallback)
      if (
        parsed.data.username &&
        parsed.data.username.toLowerCase() !== userRow.username.toLowerCase()
      ) {
        rateLimiter.recordFailure(ip, rateKey);
        return c.json({ error: 'Usuario o contraseña incorrectos' }, 401);
      }

      const passwordSupplied = Boolean(parsed.data.password);
      if (passwordSupplied) {
        if (!verifyPassword(parsed.data.password!, userRow.password_hash)) {
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Usuario o contraseña incorrectos' }, 401);
        }
      }

      if (userRow.totp_enabled === 1) {
        if (!parsed.data.totp_code) {
          if (passwordSupplied) {
            return c.json({
              step: 'totp_required',
              totp_required: true,
              message: 'Credenciales correctas. Introduce tu código TOTP de 6 dígitos.',
            });
          }
          return c.json({ error: 'TOTP code required to unlock terminal', totp_required: true }, 401);
        }
        if (!userRow.totp_secret) {
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Invalid TOTP code', totp_required: true }, 401);
        }
        const totpResult = verifyTotpWithStep(
          userRow.totp_secret,
          parsed.data.totp_code,
          userRow.totp_last_step
        );
        if (!totpResult.valid) {
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Código TOTP incorrecto o ya usado', totp_required: true }, 401);
        }
        db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(
          totpResult.step ?? null,
          auth.user.id
        );
        totpVerified = true;
      } else {
        if (!passwordSupplied) {
          rateLimiter.recordFailure(ip, rateKey);
          return c.json({ error: 'Usuario y contraseña requeridos' }, 401);
        }
        totpRecommended = true;
      }
    }

    rateLimiter.recordSuccess(ip, rateKey);
    const nowMs = Date.now();
    pruneTerminalSessions(nowMs);

    const terminalToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(terminalToken);
    const expiresAtMs = nowMs + TERMINAL_TTL_MS;
    terminalSessions.set(tokenHash, {
      userId: auth.user.id,
      expiresAt: expiresAtMs,
      ssh: sshConfig,
    });

    db.prepare(
      `INSERT INTO control_audit (user_id, action, target, result, created_at)
       VALUES (?, 'terminal_unlock', ?, ?, ?)`
    ).run(
      auth.user.id,
      sshConfig ? `${sshConfig.username}@${sshConfig.deviceId}` : 'terminal',
      totpVerified ? 'ok:ssh+totp' : sshConfig ? 'ok:ssh' : 'ok:password',
      nowIso
    );

    return c.json({
      terminal_token: terminalToken,
      expires_at: new Date(expiresAtMs).toISOString(),
      expires_in_seconds: Math.floor(TERMINAL_TTL_MS / 1000),
      totp_verified: totpVerified,
      ...(sshConfig ? { ssh_user: sshConfig.username, ssh_host: sshConfig.host } : {}),
      ...(totpRecommended ? { totp_recommended: true } : {}),
    });
  });

  app.post('/:id/terminal/exec', async (c) => {
    const auth = c.get('auth');
    const deviceId = c.req.param('id');
    const rawTermToken = (c.req.header('x-terminal-token') || '').trim();
    if (!rawTermToken) {
      return c.json({ error: 'Terminal locked: X-Terminal-Token required' }, 401);
    }

    const nowMs = Date.now();
    pruneTerminalSessions(nowMs);
    const tokenHash = hashToken(rawTermToken);
    const session = terminalSessions.get(tokenHash);
    if (!session || session.userId !== auth.user.id || session.expiresAt <= nowMs) {
      return c.json({ error: 'Terminal session expired or invalid' }, 401);
    }

    // Refresh sliding 15m idle TTL
    session.expiresAt = nowMs + TERMINAL_TTL_MS;

    const body = await c.req.json().catch(() => null);
    const parsed = terminalExecSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid command payload', details: parsed.error.flatten() }, 400);
    }

    const { command } = parsed.data;
    const nowIso = new Date().toISOString();
    const redactedCmd = redactSecrets(command);

    // If unlocked via real persistent SSH connection (Termius mode), run channel exec on live client
    if (session.ssh && session.ssh.deviceId === deviceId) {
      if (!session.ssh.alive) {
        terminalSessions.delete(tokenHash);
        return c.json({ error: 'La conexión SSH se cerró. Vuelve a conectar.' }, 401);
      }
      const result = await execOnSshClient(session.ssh.client, command, 15_000);
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'terminal_exec', ?, ?, ?)`
      ).run(
        auth.user.id,
        `${session.ssh.username}@${deviceId}: ${redactedCmd}`,
        result.ok ? `ok (exit ${result.exit_code})` : `error (exit ${result.exit_code})`,
        nowIso
      );
      return c.json(result);
    }

    if (deviceId === 'homelab') {
      const result = await runShellCommand('/bin/sh', ['-lc', command], 15_000);
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'terminal_exec', ?, ?, ?)`
      ).run(
        auth.user.id,
        `homelab: ${redactedCmd}`,
        result.ok ? `ok (exit ${result.exit_code})` : `error (exit ${result.exit_code})`,
        nowIso
      );
      return c.json(result);
    }

    if (deviceId === 'pc-principal') {
      const pcSshHost = (process.env.PC_SSH_HOST || '').trim();
      if (!pcSshHost) {
        return c.json(
          {
            error:
              'La ejecución remota en PC Principal se activará cuando se monte la clave SSH de Tailscale (PC_SSH_HOST no configurado).',
          },
          503
        );
      }

      const result = await runShellCommand(
        'ssh',
        ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', pcSshHost, command],
        15_000
      );
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'terminal_exec', ?, ?, ?)`
      ).run(
        auth.user.id,
        `pc-principal: ${redactedCmd}`,
        result.ok ? `ok (exit ${result.exit_code})` : `error (exit ${result.exit_code})`,
        nowIso
      );
      return c.json(result);
    }

    return c.json({ error: `Unknown device '${deviceId}'` }, 404);
  });

  app.get('/snippets', (c) => {
    const auth = c.get('auth');
    seedDefaultSnippetsIfEmpty(db, auth.user.id);

    const deviceId = c.req.query('device_id')?.trim();
    const rows = deviceId
      ? (db
          .prepare(
            'SELECT * FROM terminal_snippets WHERE user_id = ? AND device_id = ? ORDER BY id ASC'
          )
          .all(auth.user.id, deviceId) as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM terminal_snippets WHERE user_id = ? ORDER BY id ASC')
          .all(auth.user.id) as Record<string, unknown>[]);

    return c.json({ snippets: rows.map(toTerminalSnippet) });
  });

  app.post('/snippets', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = createSnippetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid snippet payload', details: parsed.error.flatten() }, 400);
    }

    const now = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO terminal_snippets (user_id, device_id, name, command, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(auth.user.id, parsed.data.device_id, parsed.data.name, parsed.data.command, now);

    const created = db
      .prepare('SELECT * FROM terminal_snippets WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;

    return c.json({ snippet: toTerminalSnippet(created) }, 201);
  });

  app.delete('/snippets/:id', (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid snippet id' }, 400);
    }

    const result = db
      .prepare('DELETE FROM terminal_snippets WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);
    if (Number(result.changes) === 0) {
      return c.json({ error: 'Snippet not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}
