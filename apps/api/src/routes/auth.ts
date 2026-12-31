import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import { z } from 'zod';
import { changePasswordSchema, loginSchema } from '@kairos/shared';
import {
  clearSessionCookie,
  createSession,
  getClientIp,
  hashPassword,
  isPublicEntry,
  LoginRateLimiter,
  requireAuth,
  requireSession,
  setSessionCookie,
  verifyPassword,
  type AppEnv,
} from '../auth.js';
import { toUserPublic, type UserRow } from '../db.js';
import { generateTotpSecret, generateTotpUri, verifyTotpWithStep } from '../totp.js';

const totpCodeSchema = z.object({
  code: z.string().trim().length(6),
});

export function createAuthRoutes(db: DatabaseSync, rateLimiter = new LoginRateLimiter()): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post('/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid credentials payload', details: parsed.error.flatten() }, 400);
    }

    const { username, password, totp_code, device_id, device_label } = parsed.data;
    const ip = getClientIp(c);
    const limit = rateLimiter.check(ip, username);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'Too many login attempts', retry_after_sec: limit.retryAfterSec }, 429);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(username) as UserRow | undefined;

    // En la entrada pública el rol admin no existe para el login: mismo 401
    // genérico que unas credenciales inválidas y sin llegar a comprobar la
    // contraseña del administrador.
    if (isPublicEntry(c) && userRow?.role === 'admin') {
      rateLimiter.recordFailure(ip, username);
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    if (!userRow || !userRow.active || !verifyPassword(password, userRow.password_hash)) {
      rateLimiter.recordFailure(ip, username);
      return c.json({ error: 'Invalid username or password' }, 401);
    }

    let verifiedTotpStep: number | undefined;
    if (userRow.totp_enabled) {
      if (!totp_code) {
        return c.json({ error: 'TOTP code required', totp_required: true }, 401);
      }
      if (!userRow.totp_secret) {
        rateLimiter.recordFailure(ip, username);
        return c.json({ error: 'Invalid TOTP code', totp_required: true }, 401);
      }
      const totpResult = verifyTotpWithStep(
        userRow.totp_secret,
        totp_code,
        userRow.totp_last_step
      );
      if (!totpResult.valid) {
        rateLimiter.recordFailure(ip, username);
        return c.json({ error: 'Invalid TOTP code', totp_required: true }, 401);
      }
      verifiedTotpStep = totpResult.step;
    }

    // Enforce device lock for non-admin users
    const normalizedDeviceId = device_id?.trim() || null;
    const normalizedDeviceLabel = device_label?.trim() || null;
    if (userRow.role === 'user') {
      const nowIso = new Date().toISOString();
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').run(
        Number(userRow.id),
        nowIso
      );
      const maxDevices = Math.max(1, Number(userRow.max_devices ?? 1));
      if (normalizedDeviceId) {
        const activeSessions = db
          .prepare('SELECT id, device_id FROM sessions WHERE user_id = ? AND expires_at >= ?')
          .all(Number(userRow.id), nowIso) as Array<{ id: number; device_id: string | null }>;

        const otherDeviceIds = new Set<string>();
        for (const s of activeSessions) {
          if (s.device_id && s.device_id !== normalizedDeviceId) {
            otherDeviceIds.add(s.device_id);
          }
        }
        if (otherDeviceIds.size >= maxDevices) {
          return c.json(
            {
              error:
                'Cuenta bloqueada a un único dispositivo. Pide al administrador que autorice o revoque el dispositivo anterior.',
            },
            403
          );
        }

        // Replace/refresh existing session for the same device_id
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND device_id = ?').run(
          Number(userRow.id),
          normalizedDeviceId
        );
      }
    }

    if (verifiedTotpStep !== undefined) {
      db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(
        verifiedTotpStep,
        Number(userRow.id)
      );
    }

    rateLimiter.recordSuccess(ip, username);
    const { token } = createSession(db, Number(userRow.id), {
      deviceId: normalizedDeviceId,
      deviceLabel: normalizedDeviceLabel,
    });
    setSessionCookie(c, token);

    return c.json({
      user: toUserPublic(userRow),
      token,
    });
  });

  app.post('/logout', requireAuth(db, ['full', 'mcp', 'feed', 'wol']), (c) => {
    const auth = c.get('auth');
    if (auth.authType === 'session') {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(auth.tokenHash);
    }
    clearSessionCookie(c);
    return c.json({ ok: true });
  });

  app.get('/me', requireAuth(db, ['full', 'mcp', 'feed', 'wol']), (c) => {
    const auth = c.get('auth');
    return c.json({ user: auth.user });
  });

  app.post('/password', requireSession(db), async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid password payload', details: parsed.error.flatten() }, 400);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(auth.user.id) as UserRow | undefined;
    if (!userRow) {
      return c.json({ error: 'User not found' }, 404);
    }

    if (!verifyPassword(parsed.data.current_password, userRow.password_hash)) {
      return c.json({ error: 'Current password is incorrect' }, 401);
    }

    const newHash = hashPassword(parsed.data.new_password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, auth.user.id);
    // Invalidate all other active sessions on password change
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      auth.user.id,
      auth.tokenHash
    );
    return c.json({ ok: true });
  });

  app.post('/totp/setup', requireSession(db), (c) => {
    const auth = c.get('auth');
    const existing = db
      .prepare('SELECT totp_enabled FROM users WHERE id = ?')
      .get(auth.user.id) as { totp_enabled: number } | undefined;
    if (existing?.totp_enabled) {
      return c.json({ error: 'TOTP is already enabled; disable it before setting up again' }, 409);
    }

    const secret = generateTotpSecret();
    db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?').run(
      secret,
      auth.user.id
    );
    const otpauth_uri = generateTotpUri(secret, auth.user.username);
    return c.json({ secret, otpauth_uri });
  });

  app.post('/totp/verify', requireSession(db), async (c) => {
    const auth = c.get('auth');
    const ip = getClientIp(c);
    const rateKey = `totp:${auth.user.username}`;
    const limit = rateLimiter.check(ip, rateKey);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'Too many TOTP attempts', retry_after_sec: limit.retryAfterSec }, 429);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = totpCodeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid TOTP code payload' }, 400);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(auth.user.id) as UserRow | undefined;
    if (!userRow || !userRow.totp_secret) {
      return c.json({ error: 'TOTP setup not initialized' }, 400);
    }

    const totpResult = verifyTotpWithStep(
      userRow.totp_secret,
      parsed.data.code,
      userRow.totp_last_step
    );
    if (!totpResult.valid) {
      rateLimiter.recordFailure(ip, rateKey);
      return c.json({ error: 'Invalid TOTP code' }, 400);
    }

    rateLimiter.recordSuccess(ip, rateKey);
    db.prepare('UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?').run(
      totpResult.step ?? null,
      auth.user.id
    );
    // Al activar TOTP se revocan todas las demás sesiones del usuario; la
    // sesión interactiva actual se conserva para poder gestionar Ajustes.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      auth.user.id,
      auth.tokenHash
    );
    return c.json({ ok: true, totp_enabled: true });
  });

  app.post('/totp/disable', requireSession(db), async (c) => {
    const auth = c.get('auth');
    const ip = getClientIp(c);
    const rateKey = `totp:${auth.user.username}`;
    const limit = rateLimiter.check(ip, rateKey);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'Too many TOTP attempts', retry_after_sec: limit.retryAfterSec }, 429);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = totpCodeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid TOTP code payload' }, 400);
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(auth.user.id) as UserRow | undefined;
    if (!userRow || !userRow.totp_enabled || !userRow.totp_secret) {
      return c.json({ error: 'TOTP is not enabled' }, 400);
    }

    const totpResult = verifyTotpWithStep(
      userRow.totp_secret,
      parsed.data.code,
      userRow.totp_last_step
    );
    if (!totpResult.valid) {
      rateLimiter.recordFailure(ip, rateKey);
      return c.json({ error: 'Invalid TOTP code' }, 400);
    }

    rateLimiter.recordSuccess(ip, rateKey);
    db.prepare(
      'UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL WHERE id = ?'
    ).run(auth.user.id);
    return c.json({ ok: true, totp_enabled: false });
  });

  return app;
}
