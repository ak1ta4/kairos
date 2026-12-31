import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import type { ControlStatusResponse } from '@kairos/shared';
import { requireAdmin, requireAuth, type AppEnv } from '../auth.js';
import { toControlAuditEntry } from '../db.js';
import {
  getFail2banStatus,
  isValidFail2banJail,
  isValidIpAddress,
  resolveHostActionsSocketPath,
  unbanFail2banIp,
} from '../host-actions.js';

export interface ControlConfig {
  wolMac?: string;
  wolBroadcastIp?: string;
  wolPort?: number;
  wolCheckHost?: string;
  wolCheckPort?: number;
  homelabSnapshotPath?: string;
  ayudanteSocketPath?: string;
  actionsSocketPath?: string;
  tinteroUrl?: string;
  tinteroAgentUrl?: string;
  tinteroAgentToken?: string;
  sendMagicPacketImpl?: (mac: string, broadcastIp: string, port: number) => Promise<void>;
  checkTcpImpl?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
}

export interface TinteroStatus {
  running: boolean;
  models: string[];
  url: string;
  agent_configured: boolean;
}

const CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const CONTAINER_ACTION_MAP: Record<string, string> = {
  restart: 'reiniciar',
  stop: 'parar',
  start: 'arrancar',
};

function sendAyudanteRequest(
  socketPath: string,
  payload: Record<string, unknown>,
  timeoutMs = 30_000
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let settled = false;
    let buffer = '';

    const finish = (err: Error | null, data?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(data ?? {});
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => {
      const err = new Error('Timeout esperando respuesta del ayudante');
      (err as NodeJS.ErrnoException).code = 'ETIMEDOUT';
      finish(err);
    });
    socket.once('error', (err) => finish(err));
    socket.once('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          finish(null, parsed);
        } catch {
          finish(new Error(`Respuesta JSON inválida del ayudante: ${line.slice(0, 120)}`));
        }
      }
    });
    socket.once('end', () => {
      if (!settled) {
        const trimmed = buffer.trim();
        if (trimmed) {
          try {
            finish(null, JSON.parse(trimmed) as Record<string, unknown>);
            return;
          } catch {
            // fall through
          }
        }
        finish(new Error('El ayudante cerró la conexión sin respuesta'));
      }
    });
  });
}

export async function checkTinteroStatus(config: ControlConfig = {}): Promise<TinteroStatus> {
  const url = (config.tinteroUrl ?? process.env.TINTERO_URL ?? '').trim();
  const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
  const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
  const agent_configured = Boolean(agentUrl && agentToken);

  if (!url) {
    return { running: false, models: [], url: '', agent_configured };
  }

  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/v1/models`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) {
      return { running: false, models: [], url, agent_configured };
    }
    const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
    const models = Array.isArray(json.data)
      ? json.data.map((m) => (typeof m?.id === 'string' ? m.id : '')).filter(Boolean)
      : [];
    return { running: true, models, url, agent_configured };
  } catch {
    return { running: false, models: [], url, agent_configured };
  }
}

export function buildMagicPacket(mac: string): Buffer {
  const clean = mac.replace(/[:-]/g, '').trim();
  if (!/^[0-9a-fA-F]{12}$/.test(clean)) {
    throw new Error('Invalid MAC address format');
  }
  const macBytes = Buffer.from(clean, 'hex');
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export async function sendMagicPacket(
  mac: string,
  broadcastIp: string,
  port: number
): Promise<void> {
  const packet = buildMagicPacket(mac);
  await new Promise<void>((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', (err) => {
      socket.close();
      reject(err);
    });
    socket.bind(() => {
      socket.setBroadcast(true);
      socket.send(packet, 0, packet.length, port, broadcastIp, (err) => {
        socket.close();
        if (err) reject(err);
        else resolve();
      });
    });
  });
}

export async function checkTcpReachable(
  host: string,
  port: number,
  timeoutMs = 500
): Promise<boolean> {
  if (!host) return false;
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (online: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(online);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

export function createControlRoutes(db: DatabaseSync, config: ControlConfig = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post('/wol', requireAuth(db, ['wol', 'full', 'mcp']), requireAdmin(), async (c) => {
    const auth = c.get('auth');
    const mac = config.wolMac ?? process.env.WOL_MAC ?? process.env.WOL_TARGET_MAC ?? '';
    const broadcastIp = config.wolBroadcastIp ?? process.env.WOL_BROADCAST_IP ?? '255.255.255.255';
    const port = config.wolPort ?? Number(process.env.WOL_PORT || 9);
    const sender = config.sendMagicPacketImpl ?? sendMagicPacket;
    const now = new Date().toISOString();

    if (!mac) {
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'wol', ?, 'error: WOL_MAC not configured', ?)`
      ).run(auth.user.id, broadcastIp, now);
      return c.json({ error: 'WOL_MAC is not configured' }, 400);
    }

    try {
      await sender(mac, broadcastIp, port);
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'wol', ?, 'sent', ?)`
      ).run(auth.user.id, `${mac}@${broadcastIp}:${port}`, now);
      return c.json({ ok: true, status: 'sent', target: `${broadcastIp}:${port}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send magic packet';
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'wol', ?, ?, ?)`
      ).run(auth.user.id, `${mac}@${broadcastIp}:${port}`, `error: ${msg}`, now);
      return c.json({ error: 'Failed to send Wake-on-LAN packet', detail: msg }, 500);
    }
  });

  app.get('/status', requireAuth(db, ['full', 'wol']), requireAdmin(), async (c) => {
    const mac = config.wolMac ?? process.env.WOL_MAC ?? process.env.WOL_TARGET_MAC ?? '';
    const host = config.wolCheckHost ?? process.env.WOL_CHECK_HOST ?? '';
    const port = config.wolCheckPort ?? Number(process.env.WOL_CHECK_PORT || 22);
    const snapshotPath =
      config.homelabSnapshotPath ??
      process.env.HOMELAB_SNAPSHOT_PATH ??
      '/var/lib/homelab-estado/snapshot.json';
    const checkTcp = config.checkTcpImpl ?? checkTcpReachable;

    let online = false;
    let state: 'online' | 'offline' | 'unknown' = 'unknown';
    if (host) {
      online = await checkTcp(host, port, 500);
      state = online ? 'online' : 'offline';
    }

    let snapshot: Record<string, unknown> | null = null;
    let available = false;
    try {
      const raw = readFileSync(snapshotPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        snapshot = parsed as Record<string, unknown>;
        available = true;
      }
    } catch {
      available = false;
      snapshot = null;
    }

    const serviciosPath =
      process.env.HOMELAB_SERVICES_PATH ??
      '/home/orca/proyectos/homelab-debian-server/stacks/panel/servicios.json';
    const domain = process.env.HOMELAB_DOMAIN ?? 'akit4.com';
    let services: unknown[] = [];
    try {
      const rawSvc = readFileSync(serviciosPath, 'utf8').replaceAll('{dominio}', domain);
      const parsedSvc = JSON.parse(rawSvc) as unknown;
      if (Array.isArray(parsedSvc)) services = parsedSvc;
    } catch {
      services = [];
    }

    const tintero = await checkTinteroStatus(config);

    const response: ControlStatusResponse & { services?: unknown[]; tintero?: TinteroStatus } = {
      pc: {
        host,
        mac_configured: Boolean(mac),
        online,
        checked_at: new Date().toISOString(),
        state,
      },
      homelab: {
        available,
        snapshot_path: snapshotPath,
        snapshot,
      },
      services,
      tintero,
    };

    return c.json(response);
  });

  app.post(
    '/containers/:name/:action',
    requireAuth(db, ['full', 'mcp']),
    requireAdmin(),
    async (c) => {
      const auth = c.get('auth');
      const name = c.req.param('name');
      const action = c.req.param('action');

      if (!CONTAINER_NAME_RE.test(name)) {
        return c.json({ error: 'Invalid container name' }, 400);
      }

      const tipo = CONTAINER_ACTION_MAP[action];
      if (!tipo) {
        return c.json({ error: 'Invalid action; expected restart, stop, or start' }, 400);
      }

      const socketPath =
        config.ayudanteSocketPath ??
        process.env.AYUDANTE_SOCKET_PATH ??
        '/run/homelab-panel-ayudante/ayudante.sock';
      const now = new Date().toISOString();

      try {
        const result = await sendAyudanteRequest(socketPath, {
          verbo: 'accion',
          tipo,
          contenedor: name,
          quien: `kairos:${auth.user.username}`,
        });
        const ok = result.ok !== false;
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(
          auth.user.id,
          `container:${action}`,
          name,
          ok ? 'ok' : `error: ${String(result.error ?? result.mensaje ?? 'unknown')}`,
          now
        );
        return c.json({ ok, container: name, action, response: result }, ok ? 200 : 502);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        const detail = err instanceof Error ? err.message : 'Socket error';
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(auth.user.id, `container:${action}`, name, `error: ${code ?? detail}`, now);

        if (code === 'ENOENT' || code === 'EACCES') {
          return c.json(
            { error: 'Ayudante del panel no accesible desde Kairos', detail },
            503
          );
        }
        return c.json({ error: 'Error comunicando con el ayudante del panel', detail }, 502);
      }
    }
  );

  app.get(
    '/tintero/status',
    requireAuth(db, ['full', 'wol', 'mcp']),
    requireAdmin(),
    async (c) => {
      const base = await checkTinteroStatus(config);
      const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
      const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
      let agentData: Record<string, unknown> = {};
      let agentReachable = false;

      if (agentUrl && agentToken) {
        try {
          const res = await fetch(`${agentUrl.replace(/\/+$/, '')}/status`, {
            headers: { Authorization: `Bearer ${agentToken}` },
            signal: AbortSignal.timeout(1200),
          });
          if (res.ok) {
            agentData = (await res.json().catch(() => ({}))) as Record<string, unknown>;
            agentReachable = true;
          }
        } catch {
          agentReachable = false;
        }
      }

      // Direct telemetry fallback via Tailscale/LAN (:8085/metrics) if agent didn't include it
      // or returned an older idle snapshot with tok_s=0 while requests>0
      let telemetry = (agentData.telemetry as Record<string, unknown> | null | undefined) ?? null;
      const needsEnrich =
        !telemetry ||
        (Number(telemetry.requests || 0) > 0 &&
          Number(telemetry.tok_s || 0) === 0 &&
          telemetry.peak_decode == null);
      let detectedOs: 'windows' | 'linux' | undefined =
        agentData.os === 'windows' || agentData.os === 'linux' ? agentData.os : undefined;

      if (needsEnrich) {
        const metricsHosts: Array<{ url: string; os?: 'windows' | 'linux' }> = [
          ...(process.env.TINTERO_METRICS_URL ? [{ url: process.env.TINTERO_METRICS_URL }] : []),
          { url: 'http://100.126.21.119:8085/metrics', os: 'windows' },
          { url: 'http://100.79.156.27:8085/metrics', os: 'linux' },
        ];
        for (const entry of metricsHosts) {
          try {
            const mr = await fetch(entry.url, { signal: AbortSignal.timeout(700) });
            if (!mr.ok) continue;
            const m = (await mr.json()) as Record<string, any>;
            if (!detectedOs && entry.os) detectedOs = entry.os;
            const live = m?.live ?? {};
            const hw = m?.hardware ?? {};
            const eng = m?.engine ?? {};
            const totals = m?.totals ?? {};
            const lastReq = Array.isArray(m?.requests) && m.requests.length > 0 ? m.requests[0] : null;
            const gb = (b: unknown) =>
              typeof b === 'number' && b > 0 ? Number((b / 1024 ** 3).toFixed(1)) : null;
            const num = (v: unknown) =>
              typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(1)) : null;
            const peakDecode =
              typeof totals.peak_decode === 'number'
                ? num(totals.peak_decode)
                : num(totals.peak_decode?.tok_s);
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

            telemetry = {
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
              max_context: typeof eng.ctx === 'number' ? eng.ctx : 131072,
              speculation: Array.isArray(eng.speculation) && eng.speculation.length
                ? eng.speculation.join('+')
                : eng.dflash
                  ? 'DFlash2'
                  : null,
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
            break;
          } catch {
            // try next host
          }
        }
      }

      const active = Boolean(agentData.active ?? base.running ?? telemetry);
      const validModels =
        Array.isArray(agentData.models) &&
        agentData.models.every((m) => m && typeof m === 'object' && 'id' in m && 'label' in m)
          ? agentData.models
          : [
              { id: 'iq3', label: 'IQ3_XXS', desc: 'Turbo (-Turbo) · DFlash2 · ~130 tok/s' },
              { id: 'q4', label: 'Q4_K_M', desc: 'Alta calidad · DFlash2 · ~90 tok/s' },
            ];
      const { models: loadedModels, ...baseRest } = base;
      return c.json({
        ...baseRest,
        ...agentData,
        loaded_models: loadedModels,
        models: validModels,
        ...(detectedOs ? { os: detectedOs } : {}),
        active,
        telemetry,
        agent_reachable: agentReachable,
      });
    }
  );

  app.post('/tintero/model', requireAuth(db, ['full']), requireAdmin(), async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => null)) as { profile?: string } | null;
    const profile = body?.profile === 'q4' ? 'q4' : body?.profile === 'iq3' ? 'iq3' : null;
    if (!profile) return c.json({ error: 'profile must be iq3 or q4' }, 400);

    const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
    const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
    if (!agentUrl || !agentToken) return c.json({ error: 'TINTERO_AGENT no configurado' }, 400);

    const now = new Date().toISOString();
    try {
      const res = await fetch(`${agentUrl.replace(/\/+$/, '')}/model`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agentToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ profile }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => ({}));
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, 'tintero:model', ?, ?, ?)`
      ).run(auth.user.id, profile, res.ok ? 'ok' : `error: HTTP ${res.status}`, now);
      return c.json(data, res.ok ? 200 : 502);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Agent unreachable';
      return c.json(
        {
          error:
            'El agente de control (:8086) no responde en el PC. Si estás en Windows 11, ejecuta install-windows.ps1 como Administrador.',
          detail,
        },
        502
      );
    }
  });

  app.post('/tintero/engine', requireAuth(db, ['full']), requireAdmin(), async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => null)) as { engine?: string; action?: string } | null;
    const engine = String(body?.engine || '');
    const action = body?.action === 'stop' ? 'stop' : 'start';
    if (!['tintero', 'llama', 'strata', 'ollama'].includes(engine)) {
      return c.json({ error: 'engine must be tintero, llama, strata or ollama' }, 400);
    }
    const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
    const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
    if (!agentUrl || !agentToken) return c.json({ error: 'TINTERO_AGENT no configurado' }, 400);

    const now = new Date().toISOString();
    try {
      const res = await fetch(`${agentUrl.replace(/\/+$/, '')}/engine`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${agentToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ engine, action }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      db.prepare(
        `INSERT INTO control_audit (user_id, action, target, result, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(auth.user.id, `ai_engine:${action}`, engine, res.ok ? 'ok' : `error: HTTP ${res.status}`, now);
      return c.json(data, res.ok ? 200 : (res.status as 404 | 502));
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Agent unreachable';
      return c.json(
        {
          error:
            'El agente de control (:8086) no responde en el PC. Si estás en Windows 11, ejecuta install-windows.ps1 como Administrador.',
          detail,
        },
        502
      );
    }
  });

  app.post(
    '/tintero/:action',
    requireAuth(db, ['full', 'mcp']),
    requireAdmin(),
    async (c) => {
      const auth = c.get('auth');
      const action = c.req.param('action');
      if (action !== 'start' && action !== 'stop') {
        return c.json({ error: 'Invalid tintero action; expected start or stop' }, 400);
      }

      const agentUrl = (config.tinteroAgentUrl ?? process.env.TINTERO_AGENT_URL ?? '').trim();
      const agentToken = (config.tinteroAgentToken ?? process.env.TINTERO_AGENT_TOKEN ?? '').trim();
      const now = new Date().toISOString();

      if (!agentUrl || !agentToken) {
        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, 'tintero', 'error: TINTERO_AGENT not configured', ?)`
        ).run(auth.user.id, `tintero:${action}`, now);
        return c.json({ error: 'TINTERO_AGENT_URL o TINTERO_AGENT_TOKEN no configurados' }, 400);
      }

      const targetUrl = `${agentUrl.replace(/\/+$/, '')}/${action}`;
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${agentToken}` },
          signal: AbortSignal.timeout(15_000),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          db.prepare(
            `INSERT INTO control_audit (user_id, action, target, result, created_at)
             VALUES (?, ?, ?, ?, ?)`
          ).run(auth.user.id, `tintero:${action}`, agentUrl, `error: HTTP ${res.status}`, now);
          return c.json({ ok: false, error: `Tintero agent HTTP ${res.status}`, detail: data }, 502);
        }

        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, 'ok', ?)`
        ).run(auth.user.id, `tintero:${action}`, agentUrl, now);
        return c.json({ ok: true, action, agent: data });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Agent unreachable';
        const mac = config.wolMac ?? process.env.WOL_MAC ?? process.env.WOL_TARGET_MAC ?? '';
        if (action === 'start' && mac) {
          const broadcastIp =
            config.wolBroadcastIp ?? process.env.WOL_BROADCAST_IP ?? '255.255.255.255';
          const port = config.wolPort ?? Number(process.env.WOL_PORT || 9);
          const sender = config.sendMagicPacketImpl ?? sendMagicPacket;
          try {
            await sender(mac, broadcastIp, port);
            db.prepare(
              `INSERT INTO control_audit (user_id, action, target, result, created_at)
               VALUES (?, 'tintero:start', ?, 'waking_pc', ?)`
            ).run(auth.user.id, `${mac}@${broadcastIp}:${port}`, now);
            return c.json({
              ok: true,
              status: 'waking_pc',
              message:
                'PC apagado: WoL enviado, vuelve a pulsar en 20s si no arranca automático.',
            });
          } catch (wolErr) {
            const wolMsg = wolErr instanceof Error ? wolErr.message : 'WoL failed';
            db.prepare(
              `INSERT INTO control_audit (user_id, action, target, result, created_at)
               VALUES (?, 'tintero:start', ?, ?, ?)`
            ).run(auth.user.id, agentUrl, `error: agent unreachable & WoL failed: ${wolMsg}`, now);
            return c.json(
              { error: 'Agente Tintero inaccesible y fallo al enviar WoL', detail: wolMsg },
              502
            );
          }
        }

        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(auth.user.id, `tintero:${action}`, agentUrl, `error: ${detail}`, now);
        return c.json({ error: 'Agente Tintero no accesible', detail }, 502);
      }
    }
  );

  app.get('/qbittorrent', requireAuth(db, ['full']), requireAdmin(), async (c) => {
    const baseUrl = (process.env.QBITTORRENT_URL || 'http://172.30.0.13:8080').replace(/\/+$/, '');
    try {
      const [transferRes, torrentsRes] = await Promise.all([
        fetch(`${baseUrl}/api/v2/transfer/info`, { signal: AbortSignal.timeout(3000) }),
        fetch(`${baseUrl}/api/v2/torrents/info?sort=added_on&reverse=true`, {
          signal: AbortSignal.timeout(3000),
        }),
      ]);
      if (!transferRes.ok || !torrentsRes.ok) {
        return c.json({
          available: false,
          error: `qBittorrent HTTP ${transferRes.status}/${torrentsRes.status}`,
          transfer: null,
          torrents: [],
        });
      }
      const transferRaw = (await transferRes.json()) as Record<string, unknown>;
      const torrentsRaw = (await torrentsRes.json()) as Array<Record<string, unknown>>;
      const torrents = Array.isArray(torrentsRaw)
        ? torrentsRaw.slice(0, 60).map((t) => ({
            hash: String(t.hash ?? ''),
            name: String(t.name ?? 'Sin nombre'),
            state: String(t.state ?? 'unknown'),
            progress: typeof t.progress === 'number' ? t.progress : 0,
            size: typeof t.size === 'number' ? t.size : 0,
            dlspeed: typeof t.dlspeed === 'number' ? t.dlspeed : 0,
            upspeed: typeof t.upspeed === 'number' ? t.upspeed : 0,
            eta: typeof t.eta === 'number' ? t.eta : 8640000,
            category: String(t.category ?? ''),
            added_on: typeof t.added_on === 'number' ? t.added_on : 0,
            num_seeds: typeof t.num_seeds === 'number' ? t.num_seeds : 0,
            num_leechs: typeof t.num_leechs === 'number' ? t.num_leechs : 0,
          }))
        : [];

      return c.json({
        available: true,
        transfer: {
          dl_speed: typeof transferRaw.dl_info_speed === 'number' ? transferRaw.dl_info_speed : 0,
          up_speed: typeof transferRaw.up_info_speed === 'number' ? transferRaw.up_info_speed : 0,
          dht_nodes: typeof transferRaw.dht_nodes === 'number' ? transferRaw.dht_nodes : 0,
          connection_status: String(transferRaw.connection_status ?? 'unknown'),
        },
        torrents,
      });
    } catch (err) {
      return c.json({
        available: false,
        error: err instanceof Error ? err.message : 'qBittorrent inaccesible',
        transfer: null,
        torrents: [],
      });
    }
  });

  app.post(
    '/qbittorrent/:hash/:action',
    requireAuth(db, ['full']),
    requireAdmin(),
    async (c) => {
      const auth = c.get('auth');
      const hash = (c.req.param('hash') ?? '').trim();
      const action = c.req.param('action');
      if (!/^[a-fA-F0-9]{16,64}$/.test(hash) && hash !== 'all') {
        return c.json({ error: 'Invalid torrent hash' }, 400);
      }
      if (action !== 'pause' && action !== 'resume' && action !== 'delete') {
        return c.json({ error: 'Action must be pause, resume or delete' }, 400);
      }

      const baseUrl = (process.env.QBITTORRENT_URL || 'http://172.30.0.13:8080').replace(/\/+$/, '');
      const now = new Date().toISOString();
      const qbitHeaders = {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `${baseUrl}/`,
        Origin: baseUrl,
      };

      try {
        let res: Response;
        if (action === 'delete') {
          const bodyJson = (await c.req.json().catch(() => ({}))) as { delete_files?: boolean };
          const deleteFiles = bodyJson?.delete_files !== false;
          res = await fetch(`${baseUrl}/api/v2/torrents/delete`, {
            method: 'POST',
            headers: qbitHeaders,
            body: `hashes=${encodeURIComponent(hash)}&deleteFiles=${deleteFiles ? 'true' : 'false'}`,
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) {
            db.prepare(
              `INSERT INTO control_audit (user_id, action, target, result, created_at)
               VALUES (?, 'qbit:delete', ?, ?, ?)`
            ).run(auth.user.id, hash.slice(0, 12), `error: HTTP ${res.status}`, now);
            return c.json({ error: `qBittorrent HTTP ${res.status}` }, 502);
          }
          db.prepare(
            `INSERT INTO control_audit (user_id, action, target, result, created_at)
             VALUES (?, 'qbit:delete', ?, ?, ?)`
          ).run(auth.user.id, hash.slice(0, 12), deleteFiles ? 'ok:with_files' : 'ok:torrent_only', now);
          return c.json({
            ok: true,
            action,
            message: deleteFiles ? 'Torrent y archivos eliminados' : 'Torrent eliminado de la cola',
          });
        }

        const v5Endpoint = action === 'pause' ? 'stop' : 'start';
        const v4Endpoint = action === 'pause' ? 'pause' : 'resume';

        res = await fetch(`${baseUrl}/api/v2/torrents/${v5Endpoint}`, {
          method: 'POST',
          headers: qbitHeaders,
          body: `hashes=${encodeURIComponent(hash)}`,
          signal: AbortSignal.timeout(4000),
        });
        if (res.status === 404) {
          res = await fetch(`${baseUrl}/api/v2/torrents/${v4Endpoint}`, {
            method: 'POST',
            headers: qbitHeaders,
            body: `hashes=${encodeURIComponent(hash)}`,
            signal: AbortSignal.timeout(4000),
          });
        }
        if (!res.ok) {
          db.prepare(
            `INSERT INTO control_audit (user_id, action, target, result, created_at)
             VALUES (?, ?, ?, ?, ?)`
          ).run(auth.user.id, `qbit:${action}`, hash.slice(0, 12), `error: HTTP ${res.status}`, now);
          return c.json({ error: `qBittorrent HTTP ${res.status}` }, 502);
        }

        db.prepare(
          `INSERT INTO control_audit (user_id, action, target, result, created_at)
           VALUES (?, ?, ?, 'ok', ?)`
        ).run(auth.user.id, `qbit:${action}`, hash.slice(0, 12), now);
        return c.json({
          ok: true,
          action,
          message: action === 'pause' ? 'Torrent pausado' : 'Torrent reanudado',
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'qBittorrent unreachable';
        return c.json({ error: 'No se pudo contactar con qBittorrent', detail }, 502);
      }
    }
  );

  app.get('/fail2ban', requireAuth(db, ['full']), requireAdmin(), async (c) => {
    const actionsSocket = resolveHostActionsSocketPath(config.actionsSocketPath);
    let out = '';
    let banLines: string[] = [];

    if (actionsSocket) {
      try {
        const result = await getFail2banStatus(actionsSocket);
        out = result.status;
        banLines = result.recentBanLines;
      } catch {
        out = '';
        banLines = [];
      }
    } else {
      const runCmd = (cmd: string, args: string[]): Promise<string> =>
        new Promise((resolve) => {
          execFile(cmd, args, { timeout: 3000, encoding: 'utf8' }, (_err, stdout) => {
            resolve(stdout || '');
          });
        });

      out = await runCmd('sudo', ['-n', 'fail2ban-client', 'status', 'sshd']);
      const logOut = await runCmd('sudo', [
        '-n',
        'grep',
        '-h',
        ' Ban ',
        '/var/log/fail2ban.log',
        '/var/log/fail2ban.log.1',
      ]);
      banLines = logOut.split('\n');
    }

    const numMatch = (re: RegExp) => {
      const m = out.match(re);
      return m ? Number(m[1]) : 0;
    };
    const bannedLine = out.match(/Banned IP list:\s*(.*)/i)?.[1]?.trim() ?? '';
    const bannedIps = bannedLine ? bannedLine.split(/\s+/).filter(Boolean) : [];

    const recentBans = banLines
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-15)
      .reverse()
      .map((line) => {
        const m = line.match(/^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}).*\[([^\]]+)\]\s+Ban\s+(\S+)/);
        if (!m) return null;
        return { time: m[1], jail: m[2], ip: m[3] };
      })
      .filter((x): x is { time: string; jail: string; ip: string } => x !== null);

    return c.json({
      available: Boolean(out.trim()),
      jail: 'sshd',
      currently_failed: numMatch(/Currently failed:\s*(\d+)/i),
      total_failed: numMatch(/Total failed:\s*(\d+)/i),
      currently_banned: numMatch(/Currently banned:\s*(\d+)/i),
      total_banned: numMatch(/Total banned:\s*(\d+)/i),
      banned_ips: bannedIps,
      recent_bans: recentBans,
    });
  });

  app.post('/fail2ban/unban', requireAuth(db, ['full']), requireAdmin(), async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => null)) as { ip?: string; jail?: string } | null;
    const ip = (body?.ip ?? '').trim();
    const jail = (body?.jail ?? 'sshd').trim();
    if (!isValidIpAddress(ip) || !isValidFail2banJail(jail)) {
      return c.json({ error: 'Invalid IP or jail' }, 400);
    }
    const now = new Date().toISOString();
    const actionsSocket = resolveHostActionsSocketPath(config.actionsSocketPath);
    let ok = false;
    if (actionsSocket) {
      try {
        await unbanFail2banIp(actionsSocket, ip, jail);
        ok = true;
      } catch {
        ok = false;
      }
    } else {
      ok = await new Promise<boolean>((resolve) => {
        execFile('sudo', ['-n', 'fail2ban-client', 'set', jail, 'unbanip', ip], { timeout: 4000 }, (err) => {
          resolve(!err);
        });
      });
    }
    db.prepare(
      `INSERT INTO control_audit (user_id, action, target, result, created_at)
       VALUES (?, 'fail2ban:unban', ?, ?, ?)`
    ).run(auth.user.id, `${jail}:${ip}`, ok ? 'ok' : 'error', now);
    if (!ok) {
      return c.json({ error: `No se pudo desbanear ${ip}` }, 502);
    }
    return c.json({ ok: true, message: `IP ${ip} desbaneada de ${jail}` });
  });

  app.get('/audit', requireAuth(db, ['full']), requireAdmin(), (c) => {
    const limitParam = Number(c.req.query('limit'));
    const limit =
      Number.isInteger(limitParam) && limitParam >= 1 && limitParam <= 200 ? limitParam : 50;

    const rows = db
      .prepare(
        `SELECT a.*, u.username
         FROM control_audit a
         LEFT JOIN users u ON u.id = a.user_id
         ORDER BY a.id DESC
         LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];

    return c.json({ entries: rows.map(toControlAuditEntry) });
  });

  return app;
}
