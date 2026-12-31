import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';
import { generateTotpCode } from '../totp.js';

const FAKE_ADMIN = { username: 'fake-admin', password: 'FakeAdminPassword123!' };
const FAKE_SECONDARY = { username: 'fake-secondary', password: 'FakeSecondaryPassword123!' };
const PUBLIC_HEADERS = { 'X-Kairos-Public': '1' };

type RequestApp = {
  request: (input: string, init?: RequestInit) => Response | Promise<Response>;
};

async function jsonRequest(
  app: RequestApp,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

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
    // respuesta de texto plano
  }
  return { res, data, text };
}

function sessionCount(db: { prepare: (sql: string) => { get: () => unknown } }): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number };
  return Number(row.count);
}

describe('public entry contract (X-Kairos-Public: 1)', () => {
  it('blocks admin login and admin session/token access on the public entry while preserving private access', async () => {
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const before = sessionCount(db);

      const publicLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: PUBLIC_HEADERS,
        body: FAKE_ADMIN,
      });
      const invalidLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: PUBLIC_HEADERS,
        body: { username: 'fake-missing-user', password: 'FakeWrongPassword123!' },
      });
      assert.equal(publicLogin.res.status, 401);
      assert.equal(invalidLogin.res.status, 401);
      assert.deepEqual(publicLogin.data, invalidLogin.data);
      assert.equal(publicLogin.res.headers.get('set-cookie'), null);
      assert.equal((publicLogin.data as { token?: string }).token, undefined);
      assert.equal(sessionCount(db), before);

      const privateLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(privateLogin.res.status, 200);
      const adminToken = (privateLogin.data as { token: string }).token;

      const privateMe = await jsonRequest(app, '/api/auth/me', { token: adminToken });
      assert.equal(privateMe.res.status, 200);

      const publicMeBearer = await jsonRequest(app, '/api/auth/me', {
        token: adminToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(publicMeBearer.res.status, 403);

      const publicMeCookie = await jsonRequest(app, '/api/auth/me', {
        headers: { Cookie: `kairos_session=${adminToken}`, ...PUBLIC_HEADERS },
      });
      assert.equal(publicMeCookie.res.status, 403);

      const publicUsers = await jsonRequest(app, '/api/users', {
        token: adminToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(publicUsers.res.status, 403);

      const privateTokenCreate = await jsonRequest(app, '/api/tokens', {
        method: 'POST',
        token: adminToken,
        body: { name: 'fake-admin-token', scope: 'full' },
      });
      assert.equal(privateTokenCreate.res.status, 201);
      const adminApiToken = (privateTokenCreate.data as { token: string }).token;

      const publicApiToken = await jsonRequest(app, '/api/auth/me', {
        token: adminApiToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(publicApiToken.res.status, 403);
    } finally {
      db.close();
    }
  });

  it('allows secondary user login and allowed modules on the public entry without granting admin routes', async () => {
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const adminLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(adminLogin.res.status, 200);
      const adminToken = (adminLogin.data as { token: string }).token;

      const createSecondary = await jsonRequest(app, '/api/users', {
        method: 'POST',
        token: adminToken,
        body: { ...FAKE_SECONDARY, role: 'user' },
      });
      assert.equal(createSecondary.res.status, 201);

      const publicLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: PUBLIC_HEADERS,
        body: FAKE_SECONDARY,
      });
      assert.equal(publicLogin.res.status, 200);
      const secondaryToken = (publicLogin.data as { token: string }).token;

      const me = await jsonRequest(app, '/api/auth/me', {
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(me.res.status, 200);
      assert.equal((me.data as { user: { role: string } }).user.role, 'user');

      const subscriptions = await jsonRequest(app, '/api/subscriptions', {
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(subscriptions.res.status, 200);

      const expenses = await jsonRequest(app, '/api/expenses', {
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(expenses.res.status, 200);

      const aiStatus = await jsonRequest(app, '/api/ai/status', {
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(aiStatus.res.status, 200);

      const adminUsers = await jsonRequest(app, '/api/users', {
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(adminUsers.res.status, 403);

      const logout = await jsonRequest(app, '/api/auth/logout', {
        method: 'POST',
        token: secondaryToken,
        headers: PUBLIC_HEADERS,
      });
      assert.equal(logout.res.status, 200);

      const privateLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_SECONDARY,
      });
      assert.equal(privateLogin.res.status, 200);
    } finally {
      db.close();
    }
  });

  it('requires interactive session for password/TOTP config, revokes other sessions on TOTP activation, and keeps TOTP admin login working', async () => {
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const login1 = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(login1.res.status, 200);
      const token1 = (login1.data as { token: string }).token;

      const tokenCreate = await jsonRequest(app, '/api/tokens', {
        method: 'POST',
        token: token1,
        body: { name: 'fake-admin-config-token', scope: 'full' },
      });
      assert.equal(tokenCreate.res.status, 201);
      const apiToken = (tokenCreate.data as { token: string }).token;

      const apiPassword = await jsonRequest(app, '/api/auth/password', {
        method: 'POST',
        token: apiToken,
        body: { current_password: FAKE_ADMIN.password, new_password: 'FakeNewPassword123!' },
      });
      assert.equal(apiPassword.res.status, 403);

      const apiTotpSetup = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: apiToken,
      });
      assert.equal(apiTotpSetup.res.status, 403);

      const apiTotpVerify = await jsonRequest(app, '/api/auth/totp/verify', {
        method: 'POST',
        token: apiToken,
        body: { code: '000000' },
      });
      assert.equal(apiTotpVerify.res.status, 403);

      const apiTotpDisable = await jsonRequest(app, '/api/auth/totp/disable', {
        method: 'POST',
        token: apiToken,
        body: { code: '000000' },
      });
      assert.equal(apiTotpDisable.res.status, 403);

      // La sesión interactiva sí puede configurar TOTP antes de activarlo.
      const setup = await jsonRequest(app, '/api/auth/totp/setup', {
        method: 'POST',
        token: token1,
      });
      assert.equal(setup.res.status, 200);
      const secret = (setup.data as { secret: string }).secret;
      assert.ok(secret.length > 10);

      const login2 = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(login2.res.status, 200);
      const token2 = (login2.data as { token: string }).token;
      assert.notEqual(token1, token2);

      const verify = await jsonRequest(app, '/api/auth/totp/verify', {
        method: 'POST',
        token: token1,
        body: { code: generateTotpCode(secret) },
      });
      assert.equal(verify.res.status, 200);

      const currentSession = await jsonRequest(app, '/api/auth/me', { token: token1 });
      assert.equal(currentSession.res.status, 200);
      const revokedSession = await jsonRequest(app, '/api/auth/me', { token: token2 });
      assert.equal(revokedSession.res.status, 401);

      const loginWithoutTotp = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(loginWithoutTotp.res.status, 401);
      assert.equal((loginWithoutTotp.data as { totp_required?: boolean }).totp_required, true);

      const loginWithTotp = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: {
          ...FAKE_ADMIN,
          totp_code: generateTotpCode(secret, Date.now() + 30_000),
        },
      });
      assert.equal(loginWithTotp.res.status, 200);
      assert.equal((loginWithTotp.data as { user: { role: string } }).user.role, 'admin');
    } finally {
      db.close();
    }
  });

  it('does not treat other header values as the public entry marker', async () => {
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const login = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: { 'X-Kairos-Public': '0' },
        body: FAKE_ADMIN,
      });
      assert.equal(login.res.status, 200);
    } finally {
      db.close();
    }
  });
});
