import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  buildSingleTextFeed,
  createReminderSchema,
  updateReminderSchema,
} from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toReminder, toSubscription } from '../db.js';

export function createRemindersRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']));

  app.get('/', (c) => {
    const auth = c.get('auth');
    const includeDone = c.req.query('done');
    let sql = 'SELECT * FROM reminders WHERE user_id = ?';
    const params: (string | number)[] = [auth.user.id];

    if (includeDone === 'false' || includeDone === '0') {
      sql += ' AND done = 0';
    } else if (includeDone === 'true' || includeDone === '1') {
      sql += ' AND done = 1';
    }

    sql += ' ORDER BY done ASC, priority DESC, due_at ASC, id DESC';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    return c.json({ reminders: rows.map(toReminder) });
  });

  app.post('/', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = createReminderSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reminder payload', details: parsed.error.flatten() }, 400);
    }

    const data = parsed.data;
    if (data.subscription_id != null) {
      const sub = db
        .prepare('SELECT id FROM subscriptions WHERE id = ? AND user_id = ?')
        .get(data.subscription_id, auth.user.id);
      if (!sub) {
        return c.json({ error: 'Referenced subscription not found' }, 404);
      }
    }

    const now = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO reminders (user_id, subscription_id, text, due_at, done, show_in_feed, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        auth.user.id,
        data.subscription_id ?? null,
        data.text,
        data.due_at ?? null,
        data.done ? 1 : 0,
        data.show_in_feed ? 1 : 0,
        data.priority,
        now,
        now
      );

    const created = db
      .prepare('SELECT * FROM reminders WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;
    return c.json({ reminder: toReminder(created) }, 201);
  });

  app.patch('/:id', async (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid reminder id' }, 400);
    }

    const existingRow = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?')
      .get(id, auth.user.id) as Record<string, unknown> | undefined;
    if (!existingRow) {
      return c.json({ error: 'Reminder not found' }, 404);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateReminderSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reminder update', details: parsed.error.flatten() }, 400);
    }

    const existing = toReminder(existingRow);
    const data = parsed.data;

    if (data.subscription_id !== undefined && data.subscription_id !== null) {
      const sub = db
        .prepare('SELECT id FROM subscriptions WHERE id = ? AND user_id = ?')
        .get(data.subscription_id, auth.user.id);
      if (!sub) {
        return c.json({ error: 'Referenced subscription not found' }, 404);
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE reminders
       SET subscription_id = ?, text = ?, due_at = ?, done = ?, show_in_feed = ?, priority = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      data.subscription_id !== undefined ? data.subscription_id : existing.subscription_id,
      data.text ?? existing.text,
      data.due_at !== undefined ? data.due_at : existing.due_at,
      data.done !== undefined ? (data.done ? 1 : 0) : existing.done ? 1 : 0,
      data.show_in_feed !== undefined ? (data.show_in_feed ? 1 : 0) : existing.show_in_feed ? 1 : 0,
      data.priority ?? existing.priority,
      now,
      id,
      auth.user.id
    );

    const updated = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?')
      .get(id, auth.user.id) as Record<string, unknown>;
    return c.json({ reminder: toReminder(updated) });
  });

  app.delete('/:id', (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid reminder id' }, 400);
    }

    const result = db
      .prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);
    if (Number(result.changes) === 0) {
      return c.json({ error: 'Reminder not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}

export function createFeedRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/text', requireAuth(db, ['feed', 'full', 'mcp']), (c) => {
    const auth = c.get('auth');
    const reminderRows = db
      .prepare('SELECT * FROM reminders WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];
    const subscriptionRows = db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];

    const maxCharsParam = Number(c.req.query('maxChars'));
    const maxChars =
      Number.isFinite(maxCharsParam) && maxCharsParam >= 20 && maxCharsParam <= 500
        ? maxCharsParam
        : 140;

    const feed = buildSingleTextFeed(
      reminderRows.map(toReminder),
      subscriptionRows.map(toSubscription),
      { maxChars }
    );

    const format = c.req.query('format');
    const accept = c.req.header('accept') || '';
    if (format === 'text' || accept.includes('text/plain')) {
      return c.text(feed.text, 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
    }

    return c.json(feed);
  });

  return app;
}
