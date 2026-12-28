import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { TokenScope, UserPublic } from '@kairos/shared';
import { toUserPublic, type UserRow } from './db.js';

export const SESSION_COOKIE_NAME = 'kairos_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AuthContext {
  user: UserPublic;
  authType: 'session' | 'api_token';
  scope: TokenScope;
  tokenHash: string;
}

export type AppEnv = {
  Variables: {
    auth: AuthContext;
  };
};

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateOpaqueToken(prefix = 'krs'): string {
  return `${prefix}_${randomBytes(32).toString('hex')}`;
}

export function setSessionCookie(c: Context, token: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isProd,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
}

interface RateLimitEntry {
  failures: number;
  blockedUntil: number;
  lastAttempt: number;
}

export class LoginRateLimiter {
  private entries = new Map<string, RateLimitEntry>();

  private key(ip: string, username: string): string {
    return `${ip}::${username.toLowerCase()}`;
  }

  check(ip: string, username: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const k = this.key(ip, username);
    const entry = this.entries.get(k);
    if (!entry) return { allowed: true, retryAfterSec: 0 };
    if (entry.blockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((entry.blockedUntil - now) / 1000),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string, username: string, now = Date.now()): void {
    const k = this.key(ip, username);
    const prev = this.entries.get(k);
    const failures = prev && now - prev.lastAttempt < 15 * 60_000 ? prev.failures + 1 : 1;
    // Progressive backoff after 3 failures: 2s, 4s, 8s, 16s... capped at 300s
    let blockedUntil = 0;
    if (failures >= 3) {
      const delaySec = Math.min(300, Math.pow(2, failures - 2));
      blockedUntil = now + delaySec * 1000;
    }
    this.entries.set(k, { failures, blockedUntil, lastAttempt: now });
  }

  recordSuccess(ip: string, username: string): void {
    this.entries.delete(this.key(ip, username));
  }
}

export function getClientIp(c: Context): string {
  const xff = c.req.header('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() || 'unknown';
  const xri = c.req.header('x-real-ip');
  if (xri) return xri.trim();
  return 'local';
}

export function createSession(db: DatabaseSync, userId: number): { token: string; expiresAt: string } {
  const token = generateOpaqueToken('ksess');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO sessions (user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(userId, tokenHash, expiresAt, now.toISOString());
  return { token, expiresAt };
}

export function resolveAuth(db: DatabaseSync, c: Context): AuthContext | null {
  let rawToken: string | undefined;
  const authHeader = c.req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    rawToken = authHeader.slice(7).trim();
  }
  if (!rawToken) {
    rawToken = getCookie(c, SESSION_COOKIE_NAME);
  }
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();

  // 1. Check sessions
  const sessionRow = db
    .prepare(
      `SELECT u.*, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (UserRow & { expires_at: string }) | undefined;

  if (sessionRow) {
    if (sessionRow.expires_at < nowIso) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    if (!sessionRow.active) return null;
    return {
      user: toUserPublic(sessionRow),
      authType: 'session',
      scope: 'full',
      tokenHash,
    };
  }

  // 2. Check API tokens
  const apiTokenRow = db
    .prepare(
      `SELECT u.*, t.id AS api_token_id, t.scope AS token_scope
       FROM api_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as (UserRow & { api_token_id: number; token_scope: TokenScope }) | undefined;

  if (apiTokenRow) {
    if (!apiTokenRow.active) return null;
    db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(
      nowIso,
      apiTokenRow.api_token_id
    );
    return {
      user: toUserPublic(apiTokenRow),
      authType: 'api_token',
      scope: apiTokenRow.token_scope,
      tokenHash,
    };
  }

  return null;
}

export function requireAuth(
  db: DatabaseSync,
  allowedScopes: TokenScope[] = ['full', 'mcp']
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = resolveAuth(db, c);
    if (!auth) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (auth.authType === 'api_token' && !allowedScopes.includes(auth.scope)) {
      return c.json({ error: 'Forbidden: insufficient token scope' }, 403);
    }
    c.set('auth', auth);
    await next();
  };
}

export function requireAdmin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!auth || auth.user.role !== 'admin') {
      return c.json({ error: 'Forbidden: admin role required' }, 403);
    }
    await next();
  };
}
