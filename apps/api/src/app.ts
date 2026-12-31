import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from './sqlite.js';
import { Hono } from 'hono';
import {
  isHttpsRequest,
  isPublicEntry,
  LoginRateLimiter,
  PUBLIC_ENTRY_ADMIN_FORBIDDEN,
  resolveAuth,
  type AppEnv,
} from './auth.js';
import { createDatabase, seedInitialAdmin } from './db.js';
import { createAiRoutes, type AiConfig } from './routes/ai.js';
import { createAuthRoutes } from './routes/auth.js';
import { createControlRoutes, type ControlConfig } from './routes/control.js';
import { createDevicesRoutes } from './routes/devices.js';
import { createExpensesRoutes } from './routes/expenses.js';
import { createFilesRoutes, type FilesConfig } from './routes/files.js';
import { createPreferencesRoutes } from './routes/preferences.js';
import { createFeedRoutes, createNoteRoutes, createRemindersRoutes } from './routes/reminders.js';
import { createSubscriptionsRoutes } from './routes/subscriptions.js';
import { createTokensRoutes } from './routes/tokens.js';
import { createUsersRoutes } from './routes/users.js';

export interface CreateAppOptions {
  db?: DatabaseSync;
  dbPath?: string;
  seedAdmin?: { username?: string; password?: string } | false;
  ai?: AiConfig;
  control?: ControlConfig;
  files?: FilesConfig;
  rateLimiter?: LoginRateLimiter;
  staticDir?: string;
}

const WEB_CSP = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https://cdn.jsdelivr.net https://cdn.simpleicons.org https://www.google.com https://*.gstatic.com",
  "media-src 'self' blob:",
  "connect-src 'self' wss:",
].join('; ');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function createApp(options: CreateAppOptions = {}): {
  app: Hono<AppEnv>;
  db: DatabaseSync;
} {
  const db = options.db ?? createDatabase(options.dbPath);

  if (options.seedAdmin !== false) {
    seedInitialAdmin(db, options.seedAdmin);
  }

  const app = new Hono<AppEnv>();

  const isApiPath = (path: string): boolean => path === '/api' || path.startsWith('/api/');

  app.use('*', async (c, next) => {
    const apiPath = isApiPath(c.req.path);
    if (apiPath) {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
    }
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', apiPath
      ? "default-src 'none'; frame-ancestors 'none'; sandbox"
      : WEB_CSP);
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (apiPath) {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
    }
    if (isHttpsRequest(c) || process.env.COOKIE_SECURE === 'true') {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  });

  // Defensa en profundidad: ninguna sesión o token de admin puede operar a través
  // de la entrada pública marcada por Caddy (X-Kairos-Public: 1).
  app.use('/api/*', async (c, next) => {
    if (isPublicEntry(c)) {
      const auth = resolveAuth(db, c);
      c.set('resolvedAuth', auth);
      if (auth?.user.role === 'admin') {
        return c.json({ error: PUBLIC_ENTRY_ADMIN_FORBIDDEN }, 403);
      }
    }
    await next();
  });

  app.onError((err, c) => {
    console.error('[kairos-api] unhandled error:', err instanceof Error ? err.name : 'Error');
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
    if (isApiPath(c.req.path)) {
      return c.json({ error: 'Internal server error' }, 500);
    }
    return c.text('Internal Server Error', 500);
  });

  app.notFound((c) => {
    if (isApiPath(c.req.path)) {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
      return c.json({ error: 'Not found' }, 404);
    }
    return c.text('Not Found', 404);
  });

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'kairos-api',
      timestamp: new Date().toISOString(),
    });
  });

  const aiConfig: AiConfig = {
    ...(options.control?.homelabSnapshotPath
      ? { homelabSnapshotPath: options.control.homelabSnapshotPath }
      : {}),
    ...options.ai,
  };

  app.route('/api/auth', createAuthRoutes(db, options.rateLimiter));
  app.route('/api/users', createUsersRoutes(db));
  app.route('/api/tokens', createTokensRoutes(db));
  app.route('/api/preferences', createPreferencesRoutes(db));
  app.route('/api/expenses', createExpensesRoutes(db));
  app.route('/api/reminders', createRemindersRoutes(db));
  app.route('/api/note', createNoteRoutes(db));
  app.route('/api/feed', createFeedRoutes(db));
  app.route('/api/subscriptions', createSubscriptionsRoutes(db));
  app.route('/api/ai', createAiRoutes(db, aiConfig));
  app.route('/api/control', createControlRoutes(db, options.control));
  app.route('/api/devices', createDevicesRoutes(db, options.control, options.rateLimiter));
  app.route('/api/files', createFilesRoutes(db, options.files));

  if (options.staticDir && existsSync(options.staticDir)) {
    const rootDir = path.resolve(options.staticDir);
    const indexPath = path.join(rootDir, 'index.html');

    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not found' }, 404);
      }

      const relPath = c.req.path.replace(/^\/+/, '');
      const candidate = path.resolve(rootDir, relPath);
      if (
        relPath &&
        candidate.startsWith(rootDir + path.sep) &&
        existsSync(candidate) &&
        statSync(candidate).isFile()
      ) {
        const ext = path.extname(candidate).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        return c.body(readFileSync(candidate), 200, { 'Content-Type': contentType });
      }

      if (existsSync(indexPath)) {
        return c.html(readFileSync(indexPath, 'utf8'));
      }

      return c.text('Not Found', 404);
    });
  }

  return { app, db };
}
