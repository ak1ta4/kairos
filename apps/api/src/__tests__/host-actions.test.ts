import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';
import {
  getFail2banStatus,
  rebootHost,
  unbanFail2banIp,
} from '../host-actions.js';

async function jsonRequest(
  app: { request: (input: string, init?: RequestInit) => Response | Promise<Response> },
  requestPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await app.request(requestPath, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // texto plano
  }
  return { res, data, text };
}

interface FakeActionsServer {
  socketPath: string;
  requests: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}

async function startFakeActionsServer(
  handler: (request: Record<string, unknown>, socket: net.Socket) => void
): Promise<FakeActionsServer> {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'kh-'));
  const socketPath = path.join(tmpDir, 'a.sock');
  const requests: Array<Record<string, unknown>> = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const newlineIndex = buffer.indexOf('\n');
      if (newlineIndex === -1) return;
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      try {
        const request = JSON.parse(line) as Record<string, unknown>;
        requests.push(request);
        handler(request, socket);
      } catch {
        socket.end('{"ok":false,"error":"invalid_request"}\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => resolve());
  });
  return {
    socketPath,
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('Kairos host-actions helper client', () => {
  it('solicita fail2ban_status por AF_UNIX y limita recent_ban_lines a las últimas 15', async () => {
    const allLines = Array.from(
      { length: 20 },
      (_, i) =>
        `2026-01-01 00:00:${String(i).padStart(2, '0')},000 x [sshd] Ban 192.0.2.${i}`
    );
    const fake = await startFakeActionsServer((_request, socket) => {
      socket.end(
        `${JSON.stringify({
          ok: true,
          status: 'Status for the jail: sshd\nCurrently failed:\t2\nCurrently banned:\t1',
          recent_ban_lines: allLines,
        })}\n`
      );
    });
    try {
      const result = await getFail2banStatus(fake.socketPath);
      assert.deepEqual(fake.requests, [{ action: 'fail2ban_status' }]);
      assert.equal(result.recentBanLines.length, 15);
      assert.equal(result.recentBanLines[0], allLines[5]);
      assert.match(result.status, /Currently banned:\s+1/);
    } finally {
      await fake.close();
    }
  });

  it('valida IP y jail localmente, envía unban/reinicio y sanea errores del helper', async () => {
    const fake = await startFakeActionsServer((request, socket) => {
      if (request.action === 'fail2ban_unban') {
        socket.end('{"ok":true}\n');
      } else if (request.action === 'reboot') {
        socket.end('{"ok":true}\n');
      } else if (request.action === 'fail2ban_status') {
        socket.end('{"ok":false,"error":"detalle_interno_secreto"}\n');
      } else {
        socket.end('{"ok":false}\n');
      }
    });
    try {
      await assert.rejects(() =>
        unbanFail2banIp(fake.socketPath, 'no-es-ip', 'sshd')
      );
      await assert.rejects(() =>
        unbanFail2banIp(fake.socketPath, '192.0.2.10', 'sshd;rm -rf /')
      );
      assert.equal(fake.requests.length, 0);

      await unbanFail2banIp(fake.socketPath, '2001:db8::10', 'sshd');
      await rebootHost(fake.socketPath);
      assert.deepEqual(fake.requests, [
        { action: 'fail2ban_unban', ip: '2001:db8::10', jail: 'sshd' },
        { action: 'reboot' },
      ]);

      await assert.rejects(
        () => getFail2banStatus(fake.socketPath),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, 'No se pudo completar la acción local');
          assert.equal(error.message.includes('detalle_interno_secreto'), false);
          return true;
        }
      );
      await assert.rejects(
        () => getFail2banStatus(fake.socketPath, { timeoutMs: 20 }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, 'No se pudo completar la acción local');
          return true;
        }
      );
    } finally {
      await fake.close();
    }
  });

  it('la API prefiere KAIROS_ACTIONS_SOCKET para fail2ban y reboot sin ejecutar sudo', async () => {
    const prevSocket = process.env.KAIROS_ACTIONS_SOCKET;
    const prevNodeEnv = process.env.NODE_ENV;
    const fake = await startFakeActionsServer((request, socket) => {
      if (request.action === 'fail2ban_status') {
        socket.end(
          `${JSON.stringify({
            ok: true,
            status:
              'Status for the jail: sshd\nCurrently failed:\t3\nTotal failed:\t4\nCurrently banned:\t1\nTotal banned:\t2\nBanned IP list:\t192.0.2.9',
            recent_ban_lines: [
              '2026-01-01 00:00:00,000 x [sshd] Ban 192.0.2.9',
            ],
          })}\n`
        );
      } else if (request.action === 'fail2ban_unban') {
        socket.end('{"ok":true}\n');
      } else if (request.action === 'reboot') {
        socket.end('{"ok":true}\n');
      } else {
        socket.end('{"ok":false}\n');
      }
    });
    process.env.KAIROS_ACTIONS_SOCKET = fake.socketPath;
    process.env.NODE_ENV = 'production';
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
    });
    try {
      const login = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      assert.equal(login.res.status, 200);
      const token = (login.data as { token: string }).token;

      const fail2ban = await jsonRequest(app, '/api/control/fail2ban', { token });
      assert.equal(fail2ban.res.status, 200);
      const status = fail2ban.data as {
        available: boolean;
        currently_failed: number;
        currently_banned: number;
        recent_bans: Array<{ ip: string; jail: string }>;
      };
      assert.equal(status.available, true);
      assert.equal(status.currently_failed, 3);
      assert.equal(status.currently_banned, 1);
      assert.equal(status.recent_bans[0].ip, '192.0.2.9');

      const invalidUnban = await jsonRequest(app, '/api/control/fail2ban/unban', {
        method: 'POST',
        token,
        body: { ip: '999.1.1.1', jail: 'sshd' },
      });
      assert.equal(invalidUnban.res.status, 400);

      const unban = await jsonRequest(app, '/api/control/fail2ban/unban', {
        method: 'POST',
        token,
        body: { ip: '192.0.2.9', jail: 'sshd' },
      });
      assert.equal(unban.res.status, 200);
      assert.equal((unban.data as { ok: boolean }).ok, true);

      const reboot = await jsonRequest(app, '/api/devices/homelab/power', {
        method: 'POST',
        token,
        body: { action: 'reboot' },
      });
      assert.equal(reboot.res.status, 200);
      await new Promise((resolve) => setTimeout(resolve, 950));

      assert.ok(
        fake.requests.some(
          (request) =>
            request.action === 'fail2ban_status' && Object.keys(request).length === 1
        )
      );
      assert.ok(
        fake.requests.some(
          (request) =>
            request.action === 'fail2ban_unban' &&
            request.ip === '192.0.2.9' &&
            request.jail === 'sshd'
        )
      );
      assert.ok(fake.requests.some((request) => request.action === 'reboot'));
    } finally {
      db.close();
      restoreEnv('KAIROS_ACTIONS_SOCKET', prevSocket);
      restoreEnv('NODE_ENV', prevNodeEnv);
      await fake.close();
    }
  });
});
