import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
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

const TERMINAL_TTL_MS = 15 * 60 * 1000; // 15 minutes sliding idle TTL
const MAX_OUTPUT_BYTES = 32 * 1024; // 32 KB

const powerActionSchema = z.object({
  action: z.enum(['wake', 'tintero_start', 'tintero_stop']),
});

const terminalUnlockSchema = z.object({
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

export function createDevicesRoutes(
  db: DatabaseSync,
  config: ControlConfig = {},
  rateLimiter = new LoginRateLimiter()
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const terminalSessions = new Map<string, TerminalSession>();

  const pruneTerminalSessions = (now: number) => {
    for (const [k, sess] of terminalSessions) {
      if (sess.expiresAt <= now) {
        terminalSessions.delete(k);
      }
    }
  };

  app.use('*', requireAuth(db, ['full']), requireAdmin());

  app.get('/', async (c) => {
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

    const homelabDevice: DeviceSummary = {
      id: 'homelab',
      name: 'Homelab',
      subtitle: 'Debian · RTX 3050',
      os: 'Debian GNU/Linux',
      gpu: 'NVIDIA RTX 3050',
      role: 'server',
      status: 'online',
      host: process.env.HOMELAB_HOST || '127.0.0.1',
      uptime_sec: asNumber(hostObj.uptime_sec),
      cpu_load: asNumber(loadArr[0]),
      ram_used_mib: asNumber(memObj.ram_usada_mib),
      ram_total_mib: asNumber(memObj.ram_total_mib),
      disk_pct: asNumber(rootDisk?.pct),
      gpu_temp_c: asNumber(gpuObj.temp_c),
      gpu_util_pct: asNumber(gpuObj.uso_pct),
      docker_running: asNumber(dockerObj.running),
      docker_total: asNumber(dockerObj.total),
      tintero_running: null,
      tintero_models: [],
      moonlight_url: null,
      can_wol: false,
      can_terminal: true,
      checked_at: nowIso,
    };

    // 2. PC Principal status + Tintero + Moonlight
    let pcStatus: 'online' | 'offline' | 'unknown' = 'unknown';
    if (pcHost) {
      const online = await checkTcp(pcHost, pcPort, 500);
      pcStatus = online ? 'online' : 'offline';
    }
    const tintero = await checkTinteroStatus(config);
    const moonlightUrl = process.env.PC_MOONLIGHT_URL || (pcHost ? `moonlight://${pcHost}` : 'moonlight://');

    const pcDevice: DeviceSummary = {
      id: 'pc-principal',
      name: 'PC Principal',
      subtitle: 'Arch · RTX 4070',
      os: 'Arch Linux',
      gpu: 'NVIDIA RTX 4070',
      role: 'workstation',
      status: pcStatus,
      host: pcHost || null,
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
      can_terminal: Boolean((process.env.PC_SSH_HOST || '').trim()),
      checked_at: nowIso,
    };

    return c.json({ devices: [homelabDevice, pcDevice] });
  });

  app.post('/:id/power', async (c) => {
    const auth = c.get('auth');
    const deviceId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = powerActionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid power action', details: parsed.error.flatten() }, 400);
    }

    if (deviceId !== 'pc-principal') {
      return c.json({ error: `Power actions are not supported for device '${deviceId}'` }, 400);
    }

    const { action } = parsed.data;
    const now = new Date().toISOString();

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

    if (userRow.totp_enabled === 1) {
      if (!parsed.data.totp_code) {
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
        return c.json({ error: 'Invalid TOTP code', totp_required: true }, 401);
      }
      db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(
        totpResult.step ?? null,
        auth.user.id
      );
      totpVerified = true;
    } else {
      if (!parsed.data.password || !verifyPassword(parsed.data.password, userRow.password_hash)) {
        rateLimiter.recordFailure(ip, rateKey);
        return c.json({ error: 'Invalid password' }, 401);
      }
      totpRecommended = true;
    }

    rateLimiter.recordSuccess(ip, rateKey);
    const nowMs = Date.now();
    pruneTerminalSessions(nowMs);

    const terminalToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(terminalToken);
    terminalSessions.set(tokenHash, {
      userId: auth.user.id,
      expiresAt: nowMs + TERMINAL_TTL_MS,
    });

    db.prepare(
      `INSERT INTO control_audit (user_id, action, target, result, created_at)
       VALUES (?, 'terminal_unlock', 'terminal', ?, ?)`
    ).run(auth.user.id, totpVerified ? 'ok:totp' : 'ok:password', nowIso);

    return c.json({
      terminal_token: terminalToken,
      expires_in_seconds: Math.floor(TERMINAL_TTL_MS / 1000),
      totp_verified: totpVerified,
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
