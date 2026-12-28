import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import type { ControlStatusResponse } from '@kairos/shared';
import { requireAdmin, requireAuth, type AppEnv } from '../auth.js';
import { toControlAuditEntry } from '../db.js';

export interface ControlConfig {
  wolMac?: string;
  wolBroadcastIp?: string;
  wolPort?: number;
  wolCheckHost?: string;
  wolCheckPort?: number;
  homelabSnapshotPath?: string;
  sendMagicPacketImpl?: (mac: string, broadcastIp: string, port: number) => Promise<void>;
  checkTcpImpl?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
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

    const response: ControlStatusResponse & { services?: unknown[] } = {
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
    };

    return c.json(response);
  });

  app.get('/audit', requireAuth(db, ['full', 'wol']), requireAdmin(), (c) => {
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
