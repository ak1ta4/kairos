import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';
import { generateTotpCode } from '../totp.js';

async function jsonRequest(
  app: { request: (input: string, init?: RequestInit) => Response | Promise<Response> },
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await app.request(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // plain text response
  }
  return { res, data, text };
}

describe('Kairos API', () => {
  it('handles health, auth login/me/logout, TOTP, and admin user creation', async () => {
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
    });

    try {
      const health = await jsonRequest(app, '/api/health');
      assert.equal(health.res.status, 200);
      assert.equal((health.data as { ok: boolean }).ok, true);

      // Login as admin
      const login = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      assert.equal(login.res.status, 200);
      const loginData = login.data as { user: { username: string; role: string }; token: string };
      assert.equal(loginData.user.username, 'admin');
      assert.equal(loginData.user.role, 'admin');
      assert.ok(loginData.token);
      assert.ok(login.res.headers.get('set-cookie')?.includes('kairos_session='));

      // /me with Bearer token
      const me = await jsonRequest(app, '/api/auth/me', { token: loginData.token });
      assert.equal(me.res.status, 200);
      assert.equal((me.data as { user: { username: string } }).user.username, 'admin');

      // Setup + verify TOTP
      const setup = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: loginData.token,
      });
      assert.equal(setup.res.status, 200);
      const { secret } = setup.data as { secret: string; otpauth_uri: string };
      const code = generateTotpCode(secret);

      const verify = await jsonRequest(app, '/api/auth/totp/verify', {
        method: 'POST',
        token: loginData.token,
        body: { code },
      });
      assert.equal(verify.res.status, 200);

      // Admin creates a second user
      const createUser = await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: loginData.token,
        body: {
          username: 'alice',
          password: 'AlicePassword123!',
          role: 'user',
          ai_daily_limit: 2,
        },
      });
      assert.equal(createUser.res.status, 201);
      assert.equal((createUser.data as { user: { username: string } }).user.username, 'alice');

      // Logout invalidates session
      const logout = await jsonRequest(app, '/api/auth/logout', {
        method: 'POST',
        token: loginData.token,
      });
      assert.equal(logout.res.status, 200);

      const meAfterLogout = await jsonRequest(app, '/api/auth/me', { token: loginData.token });
      assert.equal(meAfterLogout.res.status, 401);
    } finally {
      db.close();
    }
  });

  it('enforces strict user_id isolation and supports subscriptions CRUD, calendar, summary, reminders, and feed', async () => {
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
    });

    try {
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const adminToken = (adminLogin.data as { token: string }).token;

      await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: adminToken,
        body: { username: 'bob', password: 'BobPassword123!', role: 'user' },
      });

      const bobLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'bob', password: 'BobPassword123!' },
      });
      const bobToken = (bobLogin.data as { token: string }).token;

      // Admin creates a subscription
      const createdSub = await jsonRequest(app, '/api/subscriptions', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'Netflix',
          amount_original: 12.99,
          currency: 'EUR',
          billing_cycle: 'monthly',
          next_charge_date: '2026-05-15',
          category: 'Streaming',
        },
      });
      assert.equal(createdSub.res.status, 201);
      const subId = (createdSub.data as { subscription: { id: number; billing_day: number } })
        .subscription.id;
      assert.equal(
        (createdSub.data as { subscription: { billing_day: number } }).subscription.billing_day,
        15
      );

      // Bob cannot see or modify Admin's subscription
      const bobSubs = await jsonRequest(app, '/api/subscriptions', { token: bobToken });
      assert.equal(bobSubs.res.status, 200);
      assert.equal((bobSubs.data as { subscriptions: unknown[] }).subscriptions.length, 0);

      const bobPatch = await jsonRequest(app, `/api/subscriptions/${subId}`, {
        method: 'PATCH',
        token: bobToken,
        body: { name: 'Hacked' },
      });
      assert.equal(bobPatch.res.status, 404);

      // Calendar & Summary for admin
      const cal = await jsonRequest(app, '/api/subscriptions/calendar?month=2026-05', {
        token: adminToken,
      });
      assert.equal(cal.res.status, 200);
      const calData = cal.data as {
        days_in_month: number;
        cashflow_eur: number;
        days: Array<{ day: number; items: Array<{ name: string }> }>;
      };
      assert.equal(calData.days_in_month, 31);
      assert.equal(calData.cashflow_eur, 12.99);
      assert.equal(calData.days[14].items[0].name, 'Netflix');

      const summary = await jsonRequest(app, '/api/subscriptions/summary?month=2026-05', {
        token: adminToken,
      });
      assert.equal(summary.res.status, 200);
      assert.equal((summary.data as { active_count: number }).active_count, 1);

      // Reminders & /api/feed/text (JSON and text/plain with scoped feed token)
      const rem = await jsonRequest(app, '/api/reminders', {
        method: 'POST',
        token: adminToken,
        body: { text: 'Revisar factura fibra', priority: 5, show_in_feed: true },
      });
      assert.equal(rem.res.status, 201);

      const feedTokenRes = await jsonRequest(app, '/api/tokens', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Mado Notch', scope: 'feed' },
      });
      assert.equal(feedTokenRes.res.status, 201);
      const feedToken = (feedTokenRes.data as { token: string }).token;

      const feedJson = await jsonRequest(app, '/api/feed/text', { token: feedToken });
      assert.equal(feedJson.res.status, 200);
      assert.ok((feedJson.data as { text: string }).text.includes('Revisar factura fibra'));

      const feedText = await jsonRequest(app, '/api/feed/text?format=text', {
        token: feedToken,
      });
      assert.equal(feedText.res.status, 200);
      assert.ok(feedText.res.headers.get('content-type')?.includes('text/plain'));
      assert.ok(feedText.text.includes('Revisar factura fibra'));

      // Feed token cannot access full-only endpoints
      const forbiddenSubs = await jsonRequest(app, '/api/subscriptions', { token: feedToken });
      assert.equal(forbiddenSubs.res.status, 403);
    } finally {
      db.close();
    }
  });

  it('handles AI ask with primary 429 -> fallback 200 and enforces daily limit', async () => {
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('primary.example')) {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Tu gasto mensual es 12.99 EUR.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
      ai: {
        baseUrl: 'https://primary.example/v1',
        fallbackBaseUrl: 'http://127.0.0.1:11434/v1',
        fetchImpl: mockFetch,
      },
    });

    try {
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const adminToken = (adminLogin.data as { token: string }).token;

      await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: adminToken,
        body: {
          username: 'limited',
          password: 'LimitedPassword123!',
          role: 'user',
          ai_daily_limit: 1,
        },
      });

      const userLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'limited', password: 'LimitedPassword123!' },
      });
      const userToken = (userLogin.data as { token: string }).token;

      const firstAsk = await jsonRequest(app, '/api/ai/ask', {
        method: 'POST',
        token: userToken,
        body: { question: '¿Cuánto gasto al mes?' },
      });
      assert.equal(firstAsk.res.status, 200);
      const firstData = firstAsk.data as {
        answer: string;
        used_fallback: boolean;
        usage: { used_today: number; remaining: number };
      };
      assert.equal(firstData.used_fallback, true);
      assert.equal(firstData.usage.used_today, 1);
      assert.equal(firstData.usage.remaining, 0);
      assert.equal(calls.length, 2);

      // Second ask hits daily limit (429)
      const secondAsk = await jsonRequest(app, '/api/ai/ask', {
        method: 'POST',
        token: userToken,
        body: { question: 'Otra pregunta' },
      });
      assert.equal(secondAsk.res.status, 429);
    } finally {
      db.close();
    }
  });

  it('restricts /api/control/* to admin role (403 for user) and logs WoL audit', async () => {
    let sentTarget = '';
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
      control: {
        wolMac: 'AA:BB:CC:DD:EE:FF',
        wolBroadcastIp: '192.168.1.255',
        wolPort: 9,
        wolCheckHost: '192.168.1.50',
        sendMagicPacketImpl: async (mac, ip, port) => {
          sentTarget = `${mac}@${ip}:${port}`;
        },
        checkTcpImpl: async () => true,
      },
    });

    try {
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const adminToken = (adminLogin.data as { token: string }).token;

      await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: adminToken,
        body: { username: 'regular', password: 'RegularPassword123!', role: 'user' },
      });

      const userLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'regular', password: 'RegularPassword123!' },
      });
      const userToken = (userLogin.data as { token: string }).token;

      // Non-admin gets 403 on all control endpoints
      assert.equal(
        (await jsonRequest(app, '/api/control/status', { token: userToken })).res.status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/control/wol', { method: 'POST', token: userToken })).res
          .status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/control/audit', { token: userToken })).res.status,
        403
      );

      // Admin succeeds
      const status = await jsonRequest(app, '/api/control/status', { token: adminToken });
      assert.equal(status.res.status, 200);
      assert.equal((status.data as { pc: { online: boolean } }).pc.online, true);

      const wol = await jsonRequest(app, '/api/control/wol', {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(wol.res.status, 200);
      assert.equal(sentTarget, 'AA:BB:CC:DD:EE:FF@192.168.1.255:9');

      const audit = await jsonRequest(app, '/api/control/audit', { token: adminToken });
      assert.equal(audit.res.status, 200);
      assert.equal((audit.data as { entries: unknown[] }).entries.length, 1);

      // Container actions: 403 for non-admin, 400 for invalid action
      assert.equal(
        (
          await jsonRequest(app, '/api/control/containers/nginx/restart', {
            method: 'POST',
            token: userToken,
          })
        ).res.status,
        403
      );
      assert.equal(
        (
          await jsonRequest(app, '/api/control/containers/nginx/destroy', {
            method: 'POST',
            token: adminToken,
          })
        ).res.status,
        400
      );

      // Tintero: 403 for non-admin
      assert.equal(
        (await jsonRequest(app, '/api/control/tintero/status', { token: userToken })).res.status,
        403
      );
      assert.equal(
        (
          await jsonRequest(app, '/api/control/tintero/start', {
            method: 'POST',
            token: userToken,
          })
        ).res.status,
        403
      );
    } finally {
      db.close();
    }
  });

  it('supports GET/PUT /api/note, pinned feed prepend, and ETag 304 on feed, reminders, and subscriptions', async () => {
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
    });

    try {
      const login = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const token = (login.data as { token: string }).token;

      // Default empty note
      const emptyNote = await jsonRequest(app, '/api/note', { token });
      assert.equal(emptyNote.res.status, 200);
      assert.equal((emptyNote.data as { text: string; pinned: boolean }).text, '');
      assert.equal((emptyNote.data as { text: string; pinned: boolean }).pinned, true);

      // Update note
      const putNote = await jsonRequest(app, '/api/note', {
        method: 'PUT',
        token,
        body: { text: 'Comprar café', pinned: true },
      });
      assert.equal(putNote.res.status, 200);
      assert.equal((putNote.data as { text: string }).text, 'Comprar café');
      assert.ok((putNote.data as { updated_at: string }).updated_at);

      // Feed includes note and prepends it
      const feed1 = await jsonRequest(app, '/api/feed/text', { token });
      assert.equal(feed1.res.status, 200);
      const feedData = feed1.data as { text: string; note: { text: string; pinned: boolean } };
      assert.ok(feedData.text.startsWith('Comprar café'));
      assert.equal(feedData.note.text, 'Comprar café');
      const feedEtag = feed1.res.headers.get('etag');
      assert.ok(feedEtag?.startsWith('W/"'));

      // ETag 304 on /api/feed/text
      const feed304 = await jsonRequest(app, '/api/feed/text', {
        token,
        headers: { 'If-None-Match': feedEtag! },
      });
      assert.equal(feed304.res.status, 304);

      // ETag 304 on /api/reminders
      const rem1 = await jsonRequest(app, '/api/reminders', { token });
      assert.equal(rem1.res.status, 200);
      const remEtag = rem1.res.headers.get('etag');
      assert.ok(remEtag?.startsWith('W/"'));
      const rem304 = await jsonRequest(app, '/api/reminders', {
        token,
        headers: { 'If-None-Match': remEtag! },
      });
      assert.equal(rem304.res.status, 304);

      // ETag 304 on /api/subscriptions
      const sub1 = await jsonRequest(app, '/api/subscriptions', { token });
      assert.equal(sub1.res.status, 200);
      const subEtag = sub1.res.headers.get('etag');
      assert.ok(subEtag?.startsWith('W/"'));
      const sub304 = await jsonRequest(app, '/api/subscriptions', {
        token,
        headers: { 'If-None-Match': subEtag! },
      });
      assert.equal(sub304.res.status, 304);
    } finally {
      db.close();
    }
  });
});
