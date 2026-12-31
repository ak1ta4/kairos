import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import { z } from 'zod';
import { createUserSchema, userRoleSchema } from '@kairos/shared';
import { hashPassword, requireAdmin, requireAuth, type AppEnv } from '../auth.js';
import { toUserPublic, toUserSessionPublic, type UserRow } from '../db.js';

const updateUserSchema = z.object({
  role: userRoleSchema.optional(),
  ai_daily_limit: z.number().int().min(0).max(500).optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(128).optional(),
});

export function createUsersRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full']), requireAdmin());

  app.get('/', (c) => {
    const rows = db
      .prepare('SELECT * FROM users ORDER BY id ASC')
      .all() as unknown as UserRow[];
    return c.json({ users: rows.map(toUserPublic) });
  });

  app.post('/', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid user payload', details: parsed.error.flatten() }, 400);
    }

    const { username, password, role, ai_daily_limit } = parsed.data;
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return c.json({ error: 'Username already exists' }, 409);
    }

    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, role, ai_daily_limit, totp_secret, totp_enabled, active, created_at)
         VALUES (?, ?, ?, ?, NULL, 0, 1, ?)`
      )
      .run(username, passwordHash, role, ai_daily_limit, now);

    const created = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as UserRow;

    return c.json({ user: toUserPublic(created) }, 201);
  });

  app.patch('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid user id' }, 400);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid update payload', details: parsed.error.flatten() }, 400);
    }

    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as
      | UserRow
      | undefined;
    if (!existing) {
      return c.json({ error: 'User not found' }, 404);
    }

    const role = parsed.data.role ?? existing.role;
    const aiDailyLimit = parsed.data.ai_daily_limit ?? existing.ai_daily_limit;
    const active = parsed.data.active !== undefined ? (parsed.data.active ? 1 : 0) : existing.active;
    const passwordHash = parsed.data.password ? hashPassword(parsed.data.password) : existing.password_hash;

    db.prepare(
      `UPDATE users
       SET role = ?, ai_daily_limit = ?, active = ?, password_hash = ?
       WHERE id = ?`
    ).run(role, aiDailyLimit, active, passwordHash, id);

    if (active === 0) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
    return c.json({ user: toUserPublic(updated) });
  });

  app.get('/:id/sessions', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid user id' }, 400);
    }

    const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ error: 'User not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT id, device_id, device_label, created_at, expires_at
         FROM sessions
         WHERE user_id = ? AND expires_at >= ?
         ORDER BY created_at DESC`
      )
      .all(id, nowIso) as Record<string, unknown>[];

    return c.json({ sessions: rows.map(toUserSessionPublic) });
  });

  app.delete('/:id/sessions', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid user id' }, 400);
    }

    const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ error: 'User not found' }, 404);
    }

    const result = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return c.json({ ok: true, revoked: Number(result.changes) });
  });

  return app;
}
