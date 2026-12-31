import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from './sqlite.js';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { TokenScope, UserPublic } from '@kairos/shared';
import { toUserPublic, type UserRow } from './db.js';

export const SESSION_COOKIE_NAME = 'kairos_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const PUBLIC_ENTRY_HEADER = 'x-kairos-public';
export const PUBLIC_ENTRY_MARKER = '1';
export const PUBLIC_ENTRY_ADMIN_FORBIDDEN =
  'Forbidden: admin access is not allowed through the public entry';
export function isPublicEntry(c: Context): boolean {
  return c.req.header(PUBLIC_ENTRY_HEADER)?.trim() === PUBLIC_ENTRY_MARKER;
}

export interface AuthContext {
  user: UserPublic;
  authType: 'session' | 'api_token';
  scope: TokenScope;
  tokenHash: string;
}

export type AppEnv = {
  Variables: {
    auth: AuthContext;
    resolvedAuth?: AuthContext | null;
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

function forwardedProto(c: Context): string | undefined {
  const xfp = c.req.header('x-forwarded-proto');
  if (xfp) {
    const first = xfp.split(',')[0]?.trim().toLowerCase();
    if (first) return first;
  }
  const forwarded = c.req.header('forwarded');
  if (forwarded) {
    const match = forwarded.match(/(?:^|[;,\s])proto=(?:"([a-z]+)"|([a-z]+))/i);
    const proto = (match?.[1] ?? match?.[2])?.toLowerCase();
    if (proto) return proto;
  }
  return undefined;
}

export function isHttpsRequest(c: Context): boolean {
  if (forwardedProto(c) === 'https') return true;
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function isCookieSecure(c: Context): boolean {
  // Detrás de TLS la cookie siempre debe ser Secure, aunque COOKIE_SECURE=false
  // se haya dejado para compatibilidad con HTTP en la LAN.
  if (isHttpsRequest(c)) return true;

  const raw = process.env.COOKIE_SECURE;
  if (raw !== undefined && raw !== '') {
    const normalized = raw.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return process.env.NODE_ENV === 'production';
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isCookieSecure(c),
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isCookieSecure(c),
  });
}

interface RateLimitEntry {
  failures: number;
  blockedUntil: number;
  lastAttempt: number;
}

export class LoginRateLimiter {
  private entries = new Map<string, RateLimitEntry>();
  private readonly maxEntries: number;
  private readonly windowMs: number;
  private lastCleanupAt = 0;

  constructor(options: { maxEntries?: number; windowMs?: number } = {}) {
    this.maxEntries = options.maxEntries ?? 5000;
    this.windowMs = options.windowMs ?? 15 * 60_000;
  }

  get size(): number {
    return this.entries.size;
  }

  private key(ip: string, username: string): string {
    return `${ip}::${username.toLowerCase()}`;
  }

  private userKey(username: string): string {
    return `user::${username.toLowerCase()}`;
  }

  private prune(now: number, force = false): void {
    if (!force && this.entries.size < this.maxEntries && now - this.lastCleanupAt < 60_000) {
      return;
    }
    this.lastCleanupAt = now;

    for (const [k, entry] of this.entries) {
      if (entry.blockedUntil <= now && now - entry.lastAttempt >= this.windowMs) {
        this.entries.delete(k);
      }
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  private checkKey(k: string, now: number): { allowed: boolean; retryAfterSec: number } {
    const entry = this.entries.get(k);
    if (!entry) return { allowed: true, retryAfterSec: 0 };
    if (entry.blockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((entry.blockedUntil - now) / 1000),
      };
    }
    if (now - entry.lastAttempt >= this.windowMs) {
      this.entries.delete(k);
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  private recordKeyFailure(k: string, threshold: number, now: number): void {
    const prev = this.entries.get(k);
    const failures = prev && now - prev.lastAttempt < this.windowMs ? prev.failures + 1 : 1;
    let blockedUntil = 0;
    if (failures >= threshold) {
      const delaySec = Math.min(300, Math.pow(2, failures - threshold + 1));
      blockedUntil = now + delaySec * 1000;
    }
    if (prev) {
      this.entries.delete(k);
    } else if (this.entries.size >= this.maxEntries) {
      this.prune(now, true);
    }
    this.entries.set(k, { failures, blockedUntil, lastAttempt: now });
  }

  check(ip: string, username: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    this.prune(now);
    const byIp = this.checkKey(this.key(ip, username), now);
    const byUser = this.checkKey(this.userKey(username), now);
    if (!byIp.allowed || !byUser.allowed) {
      return {
        allowed: false,
        retryAfterSec: Math.max(byIp.retryAfterSec, byUser.retryAfterSec),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string, username: string, now = Date.now()): void {
    // Progressive backoff: 3 failures per IP+username, 6 failures per username across any IP
    this.recordKeyFailure(this.key(ip, username), 3, now);
    this.recordKeyFailure(this.userKey(username), 6, now);
  }

  recordSuccess(ip: string, username: string): void {
    this.entries.delete(this.key(ip, username));
    this.entries.delete(this.userKey(username));
  }
}

export function getClientIp(c: Context): string {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const xri = c.req.header('x-real-ip');
  if (xri && xri.trim()) return xri.trim();
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const parts = xff
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const rightmost = parts[parts.length - 1];
    if (rightmost) return rightmost;
  }
  return 'local';
}

export function createSession(
  db: DatabaseSync,
  userId: number,
  options?: { deviceId?: string | null; deviceLabel?: string | null }
): { token: string; expiresAt: string } {
  const token = generateOpaqueToken('ksess');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO sessions (user_id, token_hash, device_id, device_label, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    userId,
    tokenHash,
    options?.deviceId ?? null,
    options?.deviceLabel ?? null,
    expiresAt,
    now.toISOString()
  );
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

function resolveAuthForRequest(db: DatabaseSync, c: Context): AuthContext | null {
  const cached = c.get('resolvedAuth');
  return cached !== undefined ? cached : resolveAuth(db, c);
}

export function requireAuth(
  db: DatabaseSync,
  allowedScopes: TokenScope[] = ['full', 'mcp']
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = resolveAuthForRequest(db, c);
    if (!auth) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (isPublicEntry(c) && auth.user.role === 'admin') {
      return c.json({ error: PUBLIC_ENTRY_ADMIN_FORBIDDEN }, 403);
    }
    if (auth.authType === 'api_token' && !allowedScopes.includes(auth.scope)) {
      return c.json({ error: 'Forbidden: insufficient token scope' }, 403);
    }
    c.set('auth', auth);
    await next();
  };
}

export function requireSession(db: DatabaseSync): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = resolveAuthForRequest(db, c);
    if (!auth) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (isPublicEntry(c) && auth.user.role === 'admin') {
      return c.json({ error: PUBLIC_ENTRY_ADMIN_FORBIDDEN }, 403);
    }
    if (auth.authType !== 'session') {
      return c.json({ error: 'Forbidden: interactive session required' }, 403);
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
