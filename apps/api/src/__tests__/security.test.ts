import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';

const FAKE_ADMIN = { username: 'fake-admin', password: 'FakeAdminPassword123!' };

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

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('Kairos API security hardening', () => {
  it('forces Secure cookies on HTTPS production while preserving login contract, Bearer and web cookie auth', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCookieSecure = process.env.COOKIE_SECURE;
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'false';

    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const login = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-Proto': 'https' },
        body: FAKE_ADMIN,
      });
      assert.equal(login.res.status, 200);
      const body = login.data as { user?: { username?: string }; token?: string };
      assert.equal(body.user?.username, FAKE_ADMIN.username);
      assert.equal(typeof body.token, 'string');
      assert.ok(body.token && body.token.length > 20);

      const cookie = login.res.headers.get('set-cookie') ?? '';
      assert.match(cookie, /^kairos_session=/);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Lax/i);
      assert.match(cookie, /Secure/i);
      assert.match(cookie, /Path=\//);
      assert.match(cookie, /Max-Age=2592000/i);

      // Compatibilidad con clientes Bearer (app móvil/API)
      const meBearer = await jsonRequest(app, '/api/auth/me', { token: body.token });
      assert.equal(meBearer.res.status, 200);
      assert.equal((meBearer.data as { user: { username: string } }).user.username, FAKE_ADMIN.username);

      // Compatibilidad con la web basada en cookie de sesión
      const meCookie = await jsonRequest(app, '/api/auth/me', {
        headers: { Cookie: `kairos_session=${body.token}` },
      });
      assert.equal(meCookie.res.status, 200);
      assert.equal((meCookie.data as { user: { username: string } }).user.username, FAKE_ADMIN.username);

      // Logout sobre HTTPS borra la cookie con los mismos atributos de seguridad
      const logout = await jsonRequest(app, '/api/auth/logout', {
        method: 'POST',
        headers: {
          Cookie: `kairos_session=${body.token}`,
          'X-Forwarded-Proto': 'https',
        },
      });
      assert.equal(logout.res.status, 200);
      const cleared = logout.res.headers.get('set-cookie') ?? '';
      assert.match(cleared, /^kairos_session=;/);
      assert.match(cleared, /Max-Age=0/i);
      assert.match(cleared, /HttpOnly/i);
      assert.match(cleared, /SameSite=Lax/i);
      assert.match(cleared, /Secure/i);

      assert.equal((await jsonRequest(app, '/api/auth/me', { token: body.token })).res.status, 401);

      // También se reconoce HTTPS por URL directa y por cabecera Forwarded
      const directHttps = await jsonRequest(app, 'https://kairos.invalid/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(directHttps.res.status, 200);
      assert.match(directHttps.res.headers.get('set-cookie') ?? '', /Secure/i);

      const forwardedHttps = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        headers: { Forwarded: 'for=192.0.2.10;proto=https' },
        body: FAKE_ADMIN,
      });
      assert.equal(forwardedHttps.res.status, 200);
      assert.match(forwardedHttps.res.headers.get('set-cookie') ?? '', /Secure/i);
    } finally {
      db.close();
      restoreEnv('NODE_ENV', prevNodeEnv);
      restoreEnv('COOKIE_SECURE', prevCookieSecure);
    }
  });

  it('keeps HTTP LAN compatibility when COOKIE_SECURE=false and adds Secure when COOKIE_SECURE=true', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCookieSecure = process.env.COOKIE_SECURE;
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'false';

    const first = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });
    try {
      const login = await jsonRequest(first.app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(login.res.status, 200);
      const cookie = login.res.headers.get('set-cookie') ?? '';
      assert.match(cookie, /^kairos_session=/);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Lax/i);
      assert.doesNotMatch(cookie, /;\s*Secure/i);
    } finally {
      first.db.close();
    }

    process.env.COOKIE_SECURE = 'true';
    const second = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });
    try {
      const login = await jsonRequest(second.app, '/api/auth/login', {
        method: 'POST',
        body: FAKE_ADMIN,
      });
      assert.equal(login.res.status, 200);
      assert.match(login.res.headers.get('set-cookie') ?? '', /Secure/i);
    } finally {
      second.db.close();
      restoreEnv('NODE_ENV', prevNodeEnv);
      restoreEnv('COOKIE_SECURE', prevCookieSecure);
    }
  });

  it('sets Cache-Control no-store on all /api responses, including errors, and hides internal errors', async () => {
    const { app, db } = createApp({ dbPath: ':memory:', seedAdmin: FAKE_ADMIN });

    try {
      const health = await jsonRequest(app, '/api/health');
      assert.equal(health.res.status, 200);
      assert.equal(health.res.headers.get('cache-control'), 'no-store');

      const unauthorized = await jsonRequest(app, '/api/auth/me');
      assert.equal(unauthorized.res.status, 401);
      assert.equal(unauthorized.res.headers.get('cache-control'), 'no-store');

      const wrongLogin = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: FAKE_ADMIN.username, password: 'FakeWrongPassword!' },
      });
      assert.equal(wrongLogin.res.status, 401);
      assert.equal(wrongLogin.res.headers.get('cache-control'), 'no-store');

      const invalidPayload = await jsonRequest(app, '/api/auth/login', {
        method: 'POST',
        body: { username: '', password: '' },
      });
      assert.equal(invalidPayload.res.status, 400);
      assert.equal(invalidPayload.res.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(invalidPayload.text, /SyntaxError|stack|SQLITE/i);

      const malformed = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"username":',
      });
      const malformedText = await malformed.text();
      assert.equal(malformed.status, 400);
      assert.equal(malformed.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(malformedText, /SyntaxError|stack|SQLITE/i);

      const notFound = await jsonRequest(app, '/api/no-existe');
      assert.equal(notFound.res.status, 404);
      assert.equal(notFound.res.headers.get('cache-control'), 'no-store');
      assert.match(notFound.res.headers.get('content-security-policy') ?? '', /sandbox/);
      assert.deepEqual(notFound.data, { error: 'Not found' });

      // Simula un fallo interno de la base de datos con un detalle sensible ficticio
      const originalPrepare = db.prepare.bind(db);
      const secret = 'SECRET_INTERNAL_SQLITE_DETAIL_fake_123';
      (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
        if (sql.includes('FROM users WHERE username')) {
          throw new Error(secret);
        }
        return originalPrepare(sql);
      }) as typeof db.prepare;

      const originalConsoleError = console.error;
      let logged = false;
      console.error = () => {
        logged = true;
      };
      try {
        const failed = await jsonRequest(app, '/api/auth/login', {
          method: 'POST',
          body: FAKE_ADMIN,
        });
        assert.equal(failed.res.status, 500);
        assert.equal(failed.res.headers.get('cache-control'), 'no-store');
        assert.equal(failed.res.headers.get('x-content-type-options'), 'nosniff');
        assert.deepEqual(failed.data, { error: 'Internal server error' });
        assert.ok(!failed.text.includes(secret));
        assert.ok(!failed.text.includes('Error:'));
        assert.ok(!failed.text.includes(' at '));
        assert.equal(logged, true);
      } finally {
        console.error = originalConsoleError;
        (db as unknown as { prepare: typeof db.prepare }).prepare = originalPrepare;
      }

      // Fuera de /api no se fuerza no-store
      const nonApi = await jsonRequest(app, '/no-existe');
      assert.equal(nonApi.res.status, 404);
      assert.equal(nonApi.res.headers.get('cache-control'), null);
      assert.match(nonApi.res.headers.get('content-security-policy') ?? '', /script-src 'self'/);
    } finally {
      db.close();
    }
  });
});
