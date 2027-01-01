import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';
import { LoginRateLimiter } from '../auth.js';
import { createDatabase } from '../db.js';
import { DatabaseSync as SqlCipherDatabaseSync } from '../sqlite.js';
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

const DATABASE_ENV_KEYS = [
  'KAIROS_DB_KEY',
  'KAIROS_DB_KEY_FILE',
  'CREDENTIALS_DIRECTORY',
  'KAIROS_DB_MUST_EXIST',
] as const;

function isolateDatabaseEnv(): () => void {
  const previous = new Map<string, string | undefined>();
  for (const key of DATABASE_ENV_KEYS) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  return () => {
    for (const key of DATABASE_ENV_KEYS) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function pragmaScalar(value: unknown): string | undefined {
  if (Array.isArray(value)) return pragmaScalar(value[0]);
  if (value !== null && typeof value === 'object') {
    const first = Object.values(value as Record<string, unknown>)[0];
    return first === undefined || first === null ? undefined : String(first);
  }
  return value === undefined || value === null ? undefined : String(value);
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
        apiKey: 'test-primary-key',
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

  it('persists manual reminder order, local dates and explicit date removal without losing priority', async () => {
    const credentials = { username: 'admin', password: 'AdminPassword123!' };
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: credentials });
    try {
      const login = await jsonRequest(app, '/api/auth/login', { method: 'POST', body: credentials });
      const token = (login.data as { token: string }).token;
      const create = async (text: string, priority: number) => {
        const { data, res } = await jsonRequest(app, '/api/reminders', {
          token, method: 'POST', body: { text, priority, due_at: '2028-02-29', show_in_feed: false },
        });
        assert.equal(res.status, 201);
        const { reminder } = data as { reminder: { id: number; due_at: string } };
        assert.equal(reminder.due_at, '2028-02-29');
        return reminder.id;
      };
      const a = await create('Primero', 5);
      const b = await create('Segundo', 1);
      const reorder = await jsonRequest(app, '/api/reminders/reorder', {
        token, method: 'PUT', body: { ids: [b, a] },
      });
      assert.equal(reorder.res.status, 200);
      for (const due_at of ['2027-03-28', null]) {
        const edit = await jsonRequest(app, `/api/reminders/${a}`, {
          token, method: 'PATCH', body: { text: 'Editado', due_at },
        });
        assert.equal(edit.res.status, 200);
        const { data } = await jsonRequest(app, '/api/reminders?done=false', { token });
        const { reminders } = data as { reminders: Array<{ id: number; text: string; due_at: string | null;
          priority: number; show_in_feed: boolean }> };
        assert.deepEqual(reminders.map(r => r.id), [b, a]);
        assert.equal(reminders[1].text, 'Editado');
        assert.equal(reminders[1].due_at, due_at);
        assert.equal(reminders[1].priority, 5);
        assert.equal(reminders[1].show_in_feed, false);
      }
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

  it('supports GET/PUT /api/preferences with user isolation and deduplication', async () => {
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
        body: { username: 'carol', password: 'CarolPassword123!', role: 'user' },
      });
      const carolLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'carol', password: 'CarolPassword123!' },
      });
      const carolToken = (carolLogin.data as { token: string }).token;

      // Default empty preferences
      const initial = await jsonRequest(app, '/api/preferences', { token: adminToken });
      assert.equal(initial.res.status, 200);
      assert.deepEqual((initial.data as { shortcut_order: string[] }).shortcut_order, []);
      assert.deepEqual((initial.data as { pinned_shortcuts: string[] }).pinned_shortcuts, []);

      // Update order + pinned (with duplicates)
      const put1 = await jsonRequest(app, '/api/preferences', {
        method: 'PUT',
        token: adminToken,
        body: {
          shortcut_order: ['jellyfin', 'immich', 'jellyfin', 'vaultwarden'],
          pinned_shortcuts: ['immich', 'immich'],
        },
      });
      assert.equal(put1.res.status, 200);
      const pref1 = put1.data as {
        shortcut_order: string[];
        pinned_shortcuts: string[];
        updated_at: string;
      };
      assert.deepEqual(pref1.shortcut_order, ['jellyfin', 'immich', 'vaultwarden']);
      assert.deepEqual(pref1.pinned_shortcuts, ['immich']);
      assert.ok(pref1.updated_at);

      // Partial PUT preserves untouched field
      const put2 = await jsonRequest(app, '/api/preferences', {
        method: 'PUT',
        token: adminToken,
        body: { pinned_shortcuts: ['vaultwarden'] },
      });
      assert.equal(put2.res.status, 200);
      assert.deepEqual((put2.data as { shortcut_order: string[] }).shortcut_order, [
        'jellyfin',
        'immich',
        'vaultwarden',
      ]);
      assert.deepEqual((put2.data as { pinned_shortcuts: string[] }).pinned_shortcuts, [
        'vaultwarden',
      ]);

      // Carol has her own isolated preferences
      const carolPref = await jsonRequest(app, '/api/preferences', { token: carolToken });
      assert.equal(carolPref.res.status, 200);
      assert.deepEqual((carolPref.data as { shortcut_order: string[] }).shortcut_order, []);
    } finally {
      db.close();
    }
  });

  it('supports quick expenses (Apple Pay structured + Spanish free text), ETag 304, and expense token scope isolation', async () => {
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

      // Create an 'expense'-scoped token
      const expTokenRes = await jsonRequest(app, '/api/tokens', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Apple Pay Wallet', scope: 'expense' },
      });
      assert.equal(expTokenRes.res.status, 201);
      const expenseToken = (expTokenRes.data as { token: string }).token;

      // Expense token is strictly isolated from other endpoints
      assert.equal(
        (await jsonRequest(app, '/api/subscriptions', { token: expenseToken })).res.status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/control/status', { token: expenseToken })).res.status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/expenses', { token: expenseToken })).res.status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/preferences', { token: expenseToken })).res.status,
        403
      );

      // 1. Structured Apple Pay Wallet Shortcut payload with Spanish comma decimal and € symbol
      const applePay = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: expenseToken,
        body: {
          merchant: 'Mercadona',
          amount: '14,50 €',
          expense_date: '2026-05-10',
        },
      });
      assert.equal(applePay.res.status, 201);
      const exp1 = (applePay.data as {
        expense: {
          id: number;
          merchant: string;
          amount_original: number;
          currency: string;
          amount_eur: number;
          category: string;
          source: string;
        };
      }).expense;
      assert.equal(exp1.merchant, 'Mercadona');
      assert.equal(exp1.amount_original, 14.5);
      assert.equal(exp1.currency, 'EUR');
      assert.equal(exp1.amount_eur, 14.5);
      assert.equal(exp1.category, 'Supermercado');
      assert.equal(exp1.source, 'apple_pay');

      // 2. Spanish free text: "Mercadona 23,40"
      const freeText1 = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: expenseToken,
        body: {
          text: 'Mercadona 23,40',
          expense_date: '2026-05-11',
        },
      });
      assert.equal(freeText1.res.status, 201);
      const exp2 = (freeText1.data as {
        expense: { merchant: string; amount_eur: number; category: string };
      }).expense;
      assert.equal(exp2.merchant, 'Mercadona');
      assert.equal(exp2.amount_eur, 23.4);
      assert.equal(exp2.category, 'Supermercado');

      // 3. Spanish free text: "2.50€ café"
      const freeText2 = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: adminToken,
        body: {
          text: '2.50€ café',
          expense_date: '2026-05-12',
        },
      });
      assert.equal(freeText2.res.status, 201);
      const exp3 = (freeText2.data as {
        expense: { merchant: string; amount_eur: number; category: string };
      }).expense;
      assert.equal(exp3.merchant, 'Café');
      assert.equal(exp3.amount_eur, 2.5);
      assert.equal(exp3.category, 'Café');

      // 4. Spanish free text with explicit category: "Uber 11.20 transporte"
      const freeText3 = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: adminToken,
        body: {
          text: 'Uber 11.20 transporte',
          expense_date: '2026-05-13',
        },
      });
      assert.equal(freeText3.res.status, 201);
      const exp4 = (freeText3.data as {
        expense: { merchant: string; amount_eur: number; category: string };
      }).expense;
      assert.equal(exp4.merchant, 'Uber');
      assert.equal(exp4.amount_eur, 11.2);
      assert.equal(exp4.category, 'Transporte');

      // 5. Invalid free text without positive amount -> 400
      const invalidText = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: expenseToken,
        body: { text: 'Solo texto sin importe' },
      });
      assert.equal(invalidText.res.status, 400);

      const negativeText = await jsonRequest(app, '/api/expenses/quick', {
        method: 'POST',
        token: expenseToken,
        body: { text: 'Café -5€' },
      });
      assert.equal(negativeText.res.status, 400);

      // GET /api/expenses?month=2026-05 with ETag / 304
      const list = await jsonRequest(app, '/api/expenses?month=2026-05', { token: adminToken });
      assert.equal(list.res.status, 200);
      const listData = list.data as { month: string; total_eur: number; expenses: unknown[] };
      assert.equal(listData.month, '2026-05');
      assert.equal(listData.expenses.length, 4);
      assert.equal(listData.total_eur, 51.6);

      const etag = list.res.headers.get('etag');
      assert.ok(etag?.startsWith('W/"'));
      const notModified = await jsonRequest(app, '/api/expenses?month=2026-05', {
        token: adminToken,
        headers: { 'If-None-Match': etag! },
      });
      assert.equal(notModified.res.status, 304);

      // Invalid month returns 400
      const badMonth = await jsonRequest(app, '/api/expenses?month=2026-13', { token: adminToken });
      assert.equal(badMonth.res.status, 400);

      // Delete expense
      const del = await jsonRequest(app, `/api/expenses/${exp1.id}`, {
        method: 'DELETE',
        token: adminToken,
      });
      assert.equal(del.res.status, 200);
    } finally {
      db.close();
    }
  });

  it('exposes /api/ai/status, skips empty-key primary to Ollama fallback, strips <think> tags, and scopes homelab context to admin', async () => {
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'kairos-snap-'));
    const snapPath = path.join(tmpDir, 'snapshot.json');
    writeFileSync(
      snapPath,
      JSON.stringify({
        host: { load_avg: [1.1, 1.2, 1.3] },
        memoria: { ram_total_mib: 16000, ram_usada_mib: 8000 },
        discos: [{ punto: '/', pct: 55 }],
        gpu: { temp_c: 41, uso_pct: 5 },
        docker: { running: 28, total: 30, unhealthy: 0 },
      })
    );

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, body: parsedBody });
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '<think>Calculando gastos y revisando contexto...</think>\nLlevas 14,50 € en gastos este mes.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
      ai: {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: '',
        model: 'gemini-2.5-flash',
        provider: 'gemini-free',
        fallbackBaseUrl: 'http://127.0.0.1:11434/v1',
        fallbackModel: 'qwen3:4b',
        fallbackProvider: 'ollama-local',
        ollamaKeepAlive: '1m',
        homelabSnapshotPath: snapPath,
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
        body: { username: 'dave', password: 'DavePassword123!', role: 'user' },
      });
      const daveLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'dave', password: 'DavePassword123!' },
      });
      const daveToken = (daveLogin.data as { token: string }).token;

      // /api/ai/status reports fallback active because external primary has empty API key
      const status = await jsonRequest(app, '/api/ai/status', { token: adminToken });
      assert.equal(status.res.status, 200);
      const statusData = status.data as {
        available: boolean;
        primary_configured: boolean;
        fallback_configured: boolean;
        active_provider: string;
        active_model: string;
        usage: { used_today: number; daily_limit: number; remaining: number };
      };
      assert.equal(statusData.available, true);
      assert.equal(statusData.primary_configured, false);
      assert.equal(statusData.fallback_configured, true);
      assert.equal(statusData.active_provider, 'ollama-local');
      assert.equal(statusData.active_model, 'qwen3:4b');

      // Admin ask skips external primary completely and calls Ollama directly
      const askAdmin = await jsonRequest(app, '/api/ai/ask', {
        method: 'POST',
        token: adminToken,
        body: { question: '¿Cómo va el servidor y mis gastos?' },
      });
      assert.equal(askAdmin.res.status, 200);
      const askData = askAdmin.data as {
        answer: string;
        provider: string;
        model: string;
        used_fallback: boolean;
      };
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.includes('127.0.0.1:11434'));
      assert.equal(calls[0].body.keep_alive, '1m');
      assert.equal(calls[0].body.think, false);
      assert.equal(askData.used_fallback, true);
      assert.equal(askData.provider, 'ollama-local');
      assert.equal(askData.model, 'qwen3:4b');
      assert.equal(askData.answer, 'Llevas 14,50 € en gastos este mes.');
      assert.ok(!askData.answer.includes('<think>'));

      const adminSysPrompt = (
        calls[0].body.messages as Array<{ role: string; content: string }>
      )[0].content;
      assert.ok(adminSysPrompt.includes('/no_think'));
      assert.ok(adminSysPrompt.includes('Docker: 28/30'));

      // Non-admin ask must NOT receive homelab telemetry in context
      const askUser = await jsonRequest(app, '/api/ai/ask', {
        method: 'POST',
        token: daveToken,
        body: { question: '¿Qué tengo pendiente?' },
      });
      assert.equal(askUser.res.status, 200);
      const userSysPrompt = (
        calls[1].body.messages as Array<{ role: string; content: string }>
      )[0].content;
      assert.ok(!userSysPrompt.includes('Docker: 28/30'));
    } finally {
      db.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces security headers, audit hardening (TOTP setup 409, wol scope restriction, password session revocation, rate limiter cap, legacy DB migration)', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCookieSecure = process.env.COOKIE_SECURE;
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'false';

    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
    });

    try {
      // Security headers present
      const health = await jsonRequest(app, '/api/health');
      assert.equal(health.res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(health.res.headers.get('x-frame-options'), 'DENY');
      assert.equal(health.res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(
        health.res.headers.get('permissions-policy'),
        'camera=(), microphone=(), geolocation=()'
      );

      // Login with COOKIE_SECURE=false in NODE_ENV=production omits Secure flag
      const login1 = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      assert.equal(login1.res.status, 200);
      const cookieHeader = login1.res.headers.get('set-cookie') ?? '';
      assert.ok(cookieHeader.includes('kairos_session='));
      assert.ok(!cookieHeader.includes('Secure'));
      const token1 = (login1.data as { token: string }).token;

      // Second session
      const login2 = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const token2 = (login2.data as { token: string }).token;

      // Password change revokes other sessions (token2) while keeping current session (token1)
      const pwChange = await jsonRequest(app, '/api/auth/password', {
        method: 'POST',
        token: token1,
        body: { current_password: 'AdminPassword123!', new_password: 'NewAdminPassword456!' },
      });
      assert.equal(pwChange.res.status, 200);
      assert.equal((await jsonRequest(app, '/api/auth/me', { token: token1 })).res.status, 200);
      assert.equal((await jsonRequest(app, '/api/auth/me', { token: token2 })).res.status, 401);

      // TOTP setup returns 409 once TOTP is already enabled
      const setup = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: token1,
      });
      const { secret } = setup.data as { secret: string };
      const verify = await jsonRequest(app, '/api/auth/totp/verify', {
        method: 'POST',
        token: token1,
        body: { code: generateTotpCode(secret) },
      });
      assert.equal(verify.res.status, 200);

      const setupAgain = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: token1,
      });
      assert.equal(setupAgain.res.status, 409);

      // wol-scoped token cannot hit container/tintero/audit endpoints
      const wolTokenRes = await jsonRequest(app, '/api/tokens', {
        method: 'POST',
        token: token1,
        body: { name: 'iPhone WoL', scope: 'wol' },
      });
      const wolToken = (wolTokenRes.data as { token: string }).token;
      assert.equal(
        (
          await jsonRequest(app, '/api/control/containers/nginx/restart', {
            method: 'POST',
            token: wolToken,
          })
        ).res.status,
        403
      );
      assert.equal(
        (
          await jsonRequest(app, '/api/control/tintero/start', {
            method: 'POST',
            token: wolToken,
          })
        ).res.status,
        403
      );
      assert.equal(
        (await jsonRequest(app, '/api/control/audit', { token: wolToken })).res.status,
        403
      );

      // Strict month validation on subscriptions calendar & summary
      assert.equal(
        (await jsonRequest(app, '/api/subscriptions/calendar?month=2026-13', { token: token1 }))
          .res.status,
        400
      );
      assert.equal(
        (await jsonRequest(app, '/api/subscriptions/summary?month=2026-00', { token: token1 }))
          .res.status,
        400
      );

      // LoginRateLimiter bounds memory and blocks spoofed-IP brute force per username
      const limiter = new LoginRateLimiter({ maxEntries: 50 });
      const t0 = Date.now();
      for (let i = 0; i < 80; i++) {
        limiter.recordFailure(`10.0.0.${i}`, `user${i}`, t0);
      }
      assert.ok(limiter.size <= 50);

      for (let i = 0; i < 6; i++) {
        limiter.recordFailure(`192.168.1.${i}`, 'victim', t0);
      }
      assert.equal(limiter.check('192.168.99.99', 'victim', t0).allowed, false);

      // Legacy DB migration adds 'expense' scope to existing api_tokens table
      const tmpDir = mkdtempSync(path.join(tmpdir(), 'kairos-mig-'));
      const legacyDbPath = path.join(tmpDir, 'legacy.sqlite');
      try {
        const legacyKey = '0123456789abcdef'.repeat(4);
        const rawDb = new SqlCipherDatabaseSync(legacyDbPath, { encryptionKey: legacyKey });
        rawDb.exec(`
          CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'admin',
            ai_daily_limit INTEGER NOT NULL DEFAULT 25,
            totp_secret TEXT,
            totp_enabled INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );
          CREATE TABLE api_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            scope TEXT NOT NULL CHECK (scope IN ('feed', 'mcp', 'wol', 'full')),
            prefix TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            last_used_at TEXT,
            created_at TEXT NOT NULL
          );
          INSERT INTO users (id, username, password_hash, role, created_at) VALUES (1, 'admin', 'x:y', 'admin', '2026-01-01');
        `);
        rawDb.close();

        const migrated = createDatabase(legacyDbPath, { encryptionKey: legacyKey });
        migrated
          .prepare(
            `INSERT INTO api_tokens (user_id, name, scope, prefix, token_hash, created_at)
             VALUES (1, 'Apple Pay', 'expense', 'krs_expense_12', 'hash123', '2026-05-01')`
          )
          .run();
        const row = migrated
          .prepare("SELECT scope FROM api_tokens WHERE token_hash = 'hash123'")
          .get() as { scope: string };
        assert.equal(row.scope, 'expense');
        migrated.close();
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    } finally {
      db.close();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevCookieSecure === undefined) delete process.env.COOKIE_SECURE;
      else process.env.COOKIE_SECURE = prevCookieSecure;
    }
  });

  it('cifra la base SQLite en disco con SQLCipher v4 explícito, WAL cifrado y reapertura segura', () => {
    const restoreEnv = isolateDatabaseEnv();
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'kairos-enc-'));
    const dbPath = path.join(tmpDir, 'kairos.sqlite');
    const key = '0123456789abcdef'.repeat(4);
    const wrongValidKey = 'fedcba9876543210'.repeat(4);
    const marker = 'wal-marker-secreto-kairos';
    try {
      const db = createDatabase(dbPath, { encryptionKey: key });
      assert.equal(pragmaScalar(db.pragma('cipher')), 'sqlcipher');
      assert.equal(pragmaScalar(db.pragma('legacy')), '4');
      assert.equal(pragmaScalar(db.pragma('temp_store')), '2');
      assert.equal(pragmaScalar(db.pragma('journal_mode')), 'wal');
      db.pragma('wal_autocheckpoint = 0');
      db.prepare(
        `INSERT INTO users (username, password_hash, role, ai_daily_limit, totp_secret, totp_enabled, active, created_at)
         VALUES (?, 'salt:hash', 'admin', 100, NULL, 0, 1, '2026-01-01')`
      ).run(marker);

      const walRow = db.prepare('SELECT username FROM users').get() as { username: string };
      assert.equal(walRow.username, marker);
      const raw = readFileSync(dbPath);
      assert.notEqual(raw.subarray(0, 16).toString('latin1'), 'SQLite format 3\0');
      assert.equal(raw.includes(Buffer.from(marker)), false);

      const walPath = `${dbPath}-wal`;
      assert.equal(existsSync(walPath), true);
      const walRaw = readFileSync(walPath);
      assert.equal(walRaw.includes(Buffer.from(marker)), false);
      db.close();

      // Clave incorrecta pero con formato válido (64 hex): rechazo sin filtrar la clave.
      assert.throws(
        () => {
          const bad = createDatabase(dbPath, { encryptionKey: wrongValidKey });
          bad.close();
        },
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes(key), false);
          assert.equal(error.message.includes(wrongValidKey), false);
          return true;
        }
      );

      const reopened = createDatabase(dbPath, { encryptionKey: key });
      assert.equal(pragmaScalar(reopened.pragma('cipher')), 'sqlcipher');
      assert.equal(pragmaScalar(reopened.pragma('legacy')), '4');
      assert.equal(pragmaScalar(reopened.pragma('temp_store')), '2');
      assert.equal(pragmaScalar(reopened.pragma('journal_mode')), 'wal');
      const row = reopened.prepare('SELECT username FROM users').get() as { username: string };
      assert.equal(row.username, marker);
      reopened.close();

      // Una base SQLite en claro no se abre silenciosamente como cifrada.
      const plainPath = path.join(tmpDir, 'plain.sqlite');
      const rawDb = new DatabaseSync(plainPath);
      rawDb.exec('CREATE TABLE t (v TEXT)');
      rawDb.close();
      assert.throws(
        () => {
          const wrong = createDatabase(plainPath, { encryptionKey: key });
          wrong.close();
        },
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes(key), false);
          return true;
        }
      );
    } finally {
      restoreEnv();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('resuelve la clave desde variable, fichero y credencial systemd preferente, exigiendo 64 hex exactos', () => {
    const restoreEnv = isolateDatabaseEnv();
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'kairos-key-'));
    const envKey = '01'.repeat(32);
    const fileKey = '23'.repeat(32);
    const systemdKey = '45'.repeat(32);
    const otherValidKey = '67'.repeat(32);
    const invalidSecret = 'g'.repeat(64);
    try {
      // Variable de entorno.
      const envDbPath = path.join(tmpDir, 'env.sqlite');
      process.env.KAIROS_DB_KEY = envKey;
      const envDb = createDatabase(envDbPath);
      envDb.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('env-ok');");
      envDb.close();
      const envReopened = createDatabase(envDbPath);
      assert.equal(
        (envReopened.prepare('SELECT v FROM t').get() as { v: string }).v,
        'env-ok'
      );
      envReopened.close();

      process.env.KAIROS_DB_KEY = otherValidKey;
      assert.throws(
        () => {
          const bad = createDatabase(envDbPath);
          bad.close();
        },
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes(otherValidKey), false);
          return true;
        }
      );

      // Fichero KAIROS_DB_KEY_FILE (con salto de línea final).
      delete process.env.KAIROS_DB_KEY;
      const keyFile = path.join(tmpDir, 'kairos-db-key.txt');
      writeFileSync(keyFile, `${fileKey}\n`, { mode: 0o600 });
      process.env.KAIROS_DB_KEY_FILE = keyFile;
      const fileDbPath = path.join(tmpDir, 'file.sqlite');
      const fileDb = createDatabase(fileDbPath);
      fileDb.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('file-ok');");
      fileDb.close();
      const fileReopened = createDatabase(fileDbPath, { encryptionKey: fileKey });
      assert.equal(
        (fileReopened.prepare('SELECT v FROM t').get() as { v: string }).v,
        'file-ok'
      );
      fileReopened.close();

      // Credencial de systemd: prevalece sobre KAIROS_DB_KEY y KAIROS_DB_KEY_FILE.
      const credentialsDir = mkdtempSync(path.join(tmpDir, 'creds-'));
      writeFileSync(path.join(credentialsDir, 'kairos-db-key'), `${systemdKey}\n`, {
        mode: 0o600,
      });
      process.env.CREDENTIALS_DIRECTORY = credentialsDir;
      process.env.KAIROS_DB_KEY = otherValidKey;
      process.env.KAIROS_DB_KEY_FILE = keyFile;
      const systemdDbPath = path.join(tmpDir, 'systemd.sqlite');
      const systemdDb = createDatabase(systemdDbPath);
      systemdDb.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('systemd-ok');");
      systemdDb.close();
      const systemdReopened = createDatabase(systemdDbPath, { encryptionKey: systemdKey });
      assert.equal(
        (systemdReopened.prepare('SELECT v FROM t').get() as { v: string }).v,
        'systemd-ok'
      );
      systemdReopened.close();
      assert.throws(() => {
        const wrong = createDatabase(systemdDbPath, { encryptionKey: otherValidKey });
        wrong.close();
      });

      // Formatos inválidos (longitud incorrecta, no hexadecimal, vacío) sin crear archivo.
      delete process.env.CREDENTIALS_DIRECTORY;
      delete process.env.KAIROS_DB_KEY_FILE;
      for (const badKey of [invalidSecret, 'a'.repeat(63), 'a'.repeat(65), '']) {
        process.env.KAIROS_DB_KEY = badKey;
        const invalidDbPath = path.join(tmpDir, `invalid-${badKey.length}.sqlite`);
        assert.throws(
          () => {
            const bad = createDatabase(invalidDbPath);
            bad.close();
          },
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.equal(error.message.includes(invalidSecret), false);
            if (badKey.length > 0) assert.equal(error.message.includes(badKey), false);
            return true;
          }
        );
        assert.equal(existsSync(invalidDbPath), false);
      }

      // Archivo de clave con contenido inválido: falla sin exponer el contenido.
      delete process.env.KAIROS_DB_KEY;
      const invalidKeyFile = path.join(tmpDir, 'invalid-key.txt');
      writeFileSync(invalidKeyFile, invalidSecret, { mode: 0o600 });
      process.env.KAIROS_DB_KEY_FILE = invalidKeyFile;
      const invalidFileDbPath = path.join(tmpDir, 'invalid-file.sqlite');
      assert.throws(
        () => {
          const bad = createDatabase(invalidFileDbPath);
          bad.close();
        },
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes(invalidSecret), false);
          return true;
        }
      );
      assert.equal(existsSync(invalidFileDbPath), false);

      // Sin clave no se abre ni crea una base en disco, pero :memory: sigue funcionando.
      delete process.env.KAIROS_DB_KEY_FILE;
      const keylessPath = path.join(tmpDir, 'keyless.sqlite');
      assert.throws(() => {
        const bad = createDatabase(keylessPath);
        bad.close();
      });
      assert.equal(existsSync(keylessPath), false);
      process.env.KAIROS_DB_KEY = invalidSecret;
      const memoryDb = createDatabase(':memory:');
      memoryDb.exec('CREATE TABLE t (v TEXT)');
      assert.equal(pragmaScalar(memoryDb.pragma('temp_store')), '2');
      memoryDb.close();
    } finally {
      restoreEnv();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('respeta KAIROS_DB_MUST_EXIST=true sin crear archivos ni directorios accidentales', () => {
    const restoreEnv = isolateDatabaseEnv();
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'kairos-must-exist-'));
    const key = '89'.repeat(32);
    try {
      const missingDir = path.join(tmpDir, 'no-existe');
      const dbPath = path.join(missingDir, 'kairos.sqlite');
      process.env.KAIROS_DB_KEY = key;
      process.env.KAIROS_DB_MUST_EXIST = 'true';

      assert.throws(
        () => {
          const db = createDatabase(dbPath);
          db.close();
        },
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes(key), false);
          return true;
        }
      );
      assert.equal(existsSync(dbPath), false);
      assert.equal(existsSync(missingDir), false);

      const empty = path.join(tmpDir, 'empty.sqlite');
      writeFileSync(empty, '');
      assert.throws(() => createDatabase(empty));
      assert.equal(readFileSync(empty).length, 0);

      delete process.env.KAIROS_DB_MUST_EXIST;
      const created = createDatabase(dbPath);
      created.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('must-exist-ok');");
      created.close();
      assert.equal(existsSync(dbPath), true);

      process.env.KAIROS_DB_MUST_EXIST = 'true';
      const reopened = createDatabase(dbPath);
      assert.equal(
        (reopened.prepare('SELECT v FROM t').get() as { v: string }).v,
        'must-exist-ok'
      );
      reopened.close();
    } finally {
      restoreEnv();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces TOTP anti-replay, 1-device lock for user, strict user scope isolation, and admin devices + terminal + snippets', async () => {
    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
      control: {
        wolCheckHost: '192.168.1.50',
        wolMac: 'AA:BB:CC:DD:EE:FF',
        checkTcpImpl: async () => true,
        sendMagicPacketImpl: async () => {},
      },
    });

    try {
      // 1. Admin login & create standard user
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      assert.equal(adminLogin.res.status, 200);
      const adminToken = (adminLogin.data as { token: string }).token;

      const createUserRes = await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: adminToken,
        body: { username: 'eva', password: 'EvaPassword123!', role: 'user' },
      });
      assert.equal(createUserRes.res.status, 201);
      const evaId = (createUserRes.data as { user: { id: number } }).user.id;

      // 2. 1-device lock for user
      const evaDev1 = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          username: 'eva',
          password: 'EvaPassword123!',
          device_id: 'iphone-eva-1',
          device_label: 'iPhone de Eva',
        },
      });
      assert.equal(evaDev1.res.status, 200);
      const evaToken = (evaDev1.data as { token: string }).token;

      // Same device_id refreshes cleanly
      const evaDev1Refresh = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          username: 'eva',
          password: 'EvaPassword123!',
          device_id: 'iphone-eva-1',
          device_label: 'iPhone de Eva',
        },
      });
      assert.equal(evaDev1Refresh.res.status, 200);
      const evaTokenRefreshed = (evaDev1Refresh.data as { token: string }).token;
      assert.equal((await jsonRequest(app, '/api/auth/me', { token: evaToken })).res.status, 401);

      // Different device_id is blocked with 403
      const evaDev2Blocked = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          username: 'eva',
          password: 'EvaPassword123!',
          device_id: 'ipad-eva-2',
          device_label: 'iPad de Eva',
        },
      });
      assert.equal(evaDev2Blocked.res.status, 403);

      // Admin lists and revokes eva's sessions
      const listSessions = await jsonRequest(app, `/api/users/${evaId}/sessions`, {
        token: adminToken,
      });
      assert.equal(listSessions.res.status, 200);
      const sessions = (listSessions.data as { sessions: Array<{ device_id: string }> }).sessions;
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].device_id, 'iphone-eva-1');

      const revokeSessions = await jsonRequest(app, `/api/users/${evaId}/sessions`, {
        method: 'DELETE',
        token: adminToken,
      });
      assert.equal(revokeSessions.res.status, 200);
      assert.equal((revokeSessions.data as { revoked: number }).revoked, 1);

      // Now device 2 can log in
      const evaDev2Ok = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          username: 'eva',
          password: 'EvaPassword123!',
          device_id: 'ipad-eva-2',
          device_label: 'iPad de Eva',
        },
      });
      assert.equal(evaDev2Ok.res.status, 200);
      const evaToken2 = (evaDev2Ok.data as { token: string }).token;

      // 3. Strict user scope isolation: 403 on reminders, note, feed, devices
      assert.equal((await jsonRequest(app, '/api/reminders', { token: evaToken2 })).res.status, 403);
      assert.equal((await jsonRequest(app, '/api/note', { token: evaToken2 })).res.status, 403);
      assert.equal((await jsonRequest(app, '/api/feed/text', { token: evaToken2 })).res.status, 403);
      assert.equal((await jsonRequest(app, '/api/devices', { token: evaToken2 })).res.status, 403);
      assert.equal((await jsonRequest(app, '/api/subscriptions', { token: evaToken2 })).res.status, 200);
      assert.equal((await jsonRequest(app, '/api/expenses', { token: evaToken2 })).res.status, 200);
      assert.equal(evaTokenRefreshed !== evaToken2, true);

      // 4. Admin GET /api/devices
      const devicesRes = await jsonRequest(app, '/api/devices', { token: adminToken });
      assert.equal(devicesRes.res.status, 200);
      const devices = (devicesRes.data as { devices: Array<{ id: string; status: string }> }).devices;
      assert.equal(devices.length, 3);
      assert.equal(devices[0].id, 'homelab');
      assert.equal(devices[1].id, 'pc-principal');
      assert.equal(devices[1].status, 'online');
      assert.equal(devices[2].id, 'ipad-air-m2');

      // 5. Terminal unlock (password mode when TOTP not enabled) + exec
      const unlockPw = await jsonRequest(app, '/api/devices/terminal/unlock', {
        method: 'POST',
        token: adminToken,
        body: { password: 'AdminPassword123!' },
      });
      assert.equal(unlockPw.res.status, 200);
      const unlockPwData = unlockPw.data as {
        terminal_token: string;
        expires_in_seconds: number;
        totp_verified: boolean;
        totp_recommended?: boolean;
      };
      assert.ok(unlockPwData.terminal_token);
      assert.equal(unlockPwData.expires_in_seconds, 900);
      assert.equal(unlockPwData.totp_verified, false);
      assert.equal(unlockPwData.totp_recommended, true);

      // Exec without token -> 401
      const execNoToken = await jsonRequest(app, '/api/devices/homelab/terminal/exec', {
        method: 'POST',
        token: adminToken,
        body: { command: 'echo hi' },
      });
      assert.equal(execNoToken.res.status, 401);

      // Exec on homelab with valid X-Terminal-Token
      const execOk = await jsonRequest(app, '/api/devices/homelab/terminal/exec', {
        method: 'POST',
        token: adminToken,
        headers: { 'X-Terminal-Token': unlockPwData.terminal_token },
        body: { command: 'echo kairos-ok' },
      });
      assert.equal(execOk.res.status, 200);
      const execData = execOk.data as { ok: boolean; stdout: string; exit_code: number };
      assert.equal(execData.ok, true);
      assert.equal(execData.exit_code, 0);
      assert.equal(execData.stdout.trim(), 'kairos-ok');

      // Exec on pc-principal without PC_SSH_HOST -> 503
      const execPc = await jsonRequest(app, '/api/devices/pc-principal/terminal/exec', {
        method: 'POST',
        token: adminToken,
        headers: { 'X-Terminal-Token': unlockPwData.terminal_token },
        body: { command: 'uptime' },
      });
      assert.equal(execPc.res.status, 503);

      // 6. TOTP anti-replay on verify & login
      const totpSetup = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(totpSetup.res.status, 200);
      const { secret } = totpSetup.data as { secret: string };
      const currentCode = generateTotpCode(secret);

      const totpVerify = await jsonRequest(app, '/api/auth/totp/verify', {
        method: 'POST',
        token: adminToken,
        body: { code: currentCode },
      });
      assert.equal(totpVerify.res.status, 200);

      // Replaying the exact same TOTP code on login must fail (anti-replay!)
      const replayLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          username: 'admin',
          password: 'AdminPassword123!',
          totp_code: currentCode,
        },
      });
      assert.equal(replayLogin.res.status, 401);

      // Next step (+30s) code succeeds on terminal unlock
      const nextStepCode = generateTotpCode(secret, Date.now() + 30_000);
      const unlockTotp = await jsonRequest(app, '/api/devices/terminal/unlock', {
        method: 'POST',
        token: adminToken,
        body: { totp_code: nextStepCode },
      });
      assert.equal(unlockTotp.res.status, 200);
      assert.equal((unlockTotp.data as { totp_verified: boolean }).totp_verified, true);

      // 7. Termius Snippets (seeds 5 defaults, create, delete)
      const snippetsList = await jsonRequest(app, '/api/devices/snippets', { token: adminToken });
      assert.equal(snippetsList.res.status, 200);
      const seeded = (snippetsList.data as { snippets: Array<{ id: number; name: string }> }).snippets;
      assert.equal(seeded.length, 5);

      const createSnippet = await jsonRequest(app, '/api/devices/snippets', {
        method: 'POST',
        token: adminToken,
        body: { device_id: 'homelab', name: 'Kernel', command: 'uname -a' },
      });
      assert.equal(createSnippet.res.status, 201);
      const snippetId = (createSnippet.data as { snippet: { id: number } }).snippet.id;

      const deleteSnippet = await jsonRequest(app, `/api/devices/snippets/${snippetId}`, {
        method: 'DELETE',
        token: adminToken,
      });
      assert.equal(deleteSnippet.res.status, 200);
    } finally {
      db.close();
    }
  });

  it('enforces admin-only root-jailed file manager API (/api/files/*) with Range streaming', async () => {
    const rwDir = mkdtempSync(path.join(tmpdir(), 'kairos-files-rw-'));
    const roDir = mkdtempSync(path.join(tmpdir(), 'kairos-files-ro-'));
    writeFileSync(path.join(roDir, 'readonly.txt'), 'solo lectura', 'utf8');
    writeFileSync(path.join(rwDir, 'hello.txt'), '0123456789abcdefghij', 'utf8');

    const { app, db } = createApp({
      dbPath: ':memory:',
      seedAdmin: { username: 'admin', password: 'AdminPassword123!' },
      files: {
        roots: [
          { id: 'pc-sync', device: 'pc-principal', label: 'PC Sync', basePath: roDir, readonly: true },
          { id: 'datos', device: 'homelab', label: 'Datos', basePath: rwDir, readonly: false },
        ],
      },
    });

    try {
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'AdminPassword123!' },
      });
      const adminToken = (adminLogin.data as { token: string }).token;

      // Create non-admin user and verify 403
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

      const nonAdminRes = await jsonRequest(app, '/api/files/roots', { token: bobToken });
      assert.equal(nonAdminRes.res.status, 403);

      // Device-filtered roots
      const pcRoots = await jsonRequest(app, '/api/files/roots?device=pc-principal', {
        token: adminToken,
      });
      assert.equal(pcRoots.res.status, 200);
      const pcList = (pcRoots.data as { roots: Array<{ id: string; available: boolean }> }).roots;
      assert.equal(pcList.length, 1);
      assert.equal(pcList[0].id, 'pc-sync');
      assert.equal(pcList[0].available, true);

      // Path traversal ../ must return 403
      const traversal = await jsonRequest(app, '/api/files/list?root=datos&path=../../etc', {
        token: adminToken,
      });
      assert.equal(traversal.res.status, 403);

      // mkdir on readonly root must return 403
      const roMkdir = await jsonRequest(app, '/api/files/mkdir', {
        method: 'POST',
        token: adminToken,
        body: { root: 'pc-sync', path: '', name: 'nope' },
      });
      assert.equal(roMkdir.res.status, 403);

      // mkdir on rw root
      const mk = await jsonRequest(app, '/api/files/mkdir', {
        method: 'POST',
        token: adminToken,
        body: { root: 'datos', path: '', name: 'docs' },
      });
      assert.equal(mk.res.status, 201);
      assert.equal((mk.data as { path: string }).path, 'docs');

      // list (folders first)
      const listed = await jsonRequest(app, '/api/files/list?root=datos&path=&sort=name', {
        token: adminToken,
      });
      assert.equal(listed.res.status, 200);
      const listData = listed.data as {
        entries: Array<{ name: string; is_dir: boolean; kind: string }>;
      };
      assert.equal(listData.entries[0].name, 'docs');
      assert.equal(listData.entries[0].is_dir, true);
      assert.equal(listData.entries[0].kind, 'folder');
      assert.equal(listData.entries[1].name, 'hello.txt');
      assert.equal(listData.entries[1].kind, 'text');

      // upload into docs
      const form = new FormData();
      form.append('file', new File(['hola mundo'], 'nota.md', { type: 'text/markdown' }));
      const uploadRes = await app.request('/api/files/upload?root=datos&path=docs', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.equal(uploadRes.status, 201);

      // search finds nested uploaded file
      const search = await jsonRequest(app, '/api/files/search?root=datos&q=NOTA', {
        token: adminToken,
      });
      assert.equal(search.res.status, 200);
      const hits = (search.data as { entries: Array<{ path: string }> }).entries;
      assert.equal(hits.length, 1);
      assert.equal(hits[0].path, 'docs/nota.md');

      // text preview
      const textRes = await jsonRequest(app, '/api/files/text?root=datos&path=docs/nota.md', {
        token: adminToken,
      });
      assert.equal(textRes.res.status, 200);
      assert.equal((textRes.data as { content: string; truncated: boolean }).content, 'hola mundo');
      assert.equal((textRes.data as { truncated: boolean }).truncated, false);

      // raw with HTTP Range (206 Partial Content)
      const rangeRes = await app.request('/api/files/raw?root=datos&path=hello.txt', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          Range: 'bytes=0-9',
        },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-9/20');
      assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(await rangeRes.text(), '0123456789');

      // rename
      const renamed = await jsonRequest(app, '/api/files/rename', {
        method: 'POST',
        token: adminToken,
        body: { root: 'datos', path: 'docs/nota.md', new_name: 'renamed.md' },
      });
      assert.equal(renamed.res.status, 200);
      assert.equal((renamed.data as { path: string }).path, 'docs/renamed.md');

      // delete file & folder (and cannot delete root)
      const delRoot = await jsonRequest(app, '/api/files/item?root=datos&path=', {
        method: 'DELETE',
        token: adminToken,
      });
      assert.equal(delRoot.res.status, 403);

      const delDir = await jsonRequest(app, '/api/files/item?root=datos&path=docs', {
        method: 'DELETE',
        token: adminToken,
      });
      assert.equal(delDir.res.status, 200);
    } finally {
      db.close();
      rmSync(rwDir, { recursive: true, force: true });
      rmSync(roDir, { recursive: true, force: true });
    }
  });
});
