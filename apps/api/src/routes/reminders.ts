import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  buildSingleTextFeed,
  createReminderSchema,
  reorderRemindersSchema,
  updateReminderSchema,
} from '@kairos/shared';
import { requireAdmin, requireAuth, type AppEnv } from '../auth.js';
import { toReminder, toSubscription } from '../db.js';
import { computeWeakEtag, jsonWithEtag, matchesIfNoneMatch } from '../etag.js';

export function createRemindersRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']), requireAdmin());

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

    sql += ' ORDER BY done ASC, position ASC, priority DESC, due_at ASC, id DESC';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    return jsonWithEtag(c, { reminders: rows.map(toReminder) });
  });

  app.put('/reorder', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = reorderRemindersSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reorder payload', details: parsed.error.flatten() }, 400);
    }
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'UPDATE reminders SET position = ?, updated_at = ? WHERE id = ? AND user_id = ?'
    );
    db.exec('BEGIN');
    try {
      parsed.data.ids.forEach((id, idx) => {
        stmt.run(idx, now, id, auth.user.id);
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    const rows = db
      .prepare(
        'SELECT * FROM reminders WHERE user_id = ? ORDER BY done ASC, position ASC, priority DESC, due_at ASC, id DESC'
      )
      .all(auth.user.id) as Record<string, unknown>[];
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
    const maxPosRow = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS max_pos FROM reminders WHERE user_id = ?')
      .get(auth.user.id) as { max_pos?: number } | undefined;
    const nextPos = data.position ?? Number(maxPosRow?.max_pos ?? -1) + 1;

    const result = db
      .prepare(
        `INSERT INTO reminders (user_id, subscription_id, text, due_at, done, show_in_feed, priority, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        auth.user.id,
        data.subscription_id ?? null,
        data.text,
        data.due_at ?? null,
        data.done ? 1 : 0,
        data.show_in_feed ? 1 : 0,
        data.priority,
        nextPos,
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
       SET subscription_id = ?, text = ?, due_at = ?, done = ?, show_in_feed = ?, priority = ?, position = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      data.subscription_id !== undefined ? data.subscription_id : existing.subscription_id,
      data.text ?? existing.text,
      data.due_at !== undefined ? data.due_at : existing.due_at,
      data.done !== undefined ? (data.done ? 1 : 0) : existing.done ? 1 : 0,
      data.show_in_feed !== undefined ? (data.show_in_feed ? 1 : 0) : existing.show_in_feed ? 1 : 0,
      data.priority ?? existing.priority,
      data.position !== undefined ? data.position : existing.position ?? 0,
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

export interface QuickNotePayload {
  text: string;
  pinned: boolean;
  updated_at: string | null;
}

function getQuickNote(db: DatabaseSync, userId: number): QuickNotePayload {
  const row = db
    .prepare('SELECT text, pinned, updated_at FROM quick_notes WHERE user_id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  if (!row) {
    return { text: '', pinned: true, updated_at: null };
  }
  return {
    text: String(row.text ?? ''),
    pinned: Boolean(row.pinned),
    updated_at: row.updated_at == null ? null : String(row.updated_at),
  };
}

export function createNoteRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/', requireAuth(db, ['feed', 'full', 'mcp']), requireAdmin(), (c) => {
    const auth = c.get('auth');
    return c.json(getQuickNote(db, auth.user.id));
  });

  app.put('/', requireAuth(db, ['full', 'mcp']), requireAdmin(), async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: 'Invalid note payload' }, 400);
    }
    const obj = body as Record<string, unknown>;
    if (typeof obj.text !== 'string' || obj.text.length > 500) {
      return c.json({ error: 'text must be a string with at most 500 characters' }, 400);
    }
    if (obj.pinned !== undefined && typeof obj.pinned !== 'boolean') {
      return c.json({ error: 'pinned must be a boolean' }, 400);
    }

    const existing = getQuickNote(db, auth.user.id);
    const text = obj.text;
    const pinned = obj.pinned !== undefined ? obj.pinned : existing.pinned;
    const updated_at = new Date().toISOString();

    db.prepare(
      `INSERT INTO quick_notes (user_id, text, pinned, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         text = excluded.text,
         pinned = excluded.pinned,
         updated_at = excluded.updated_at`
    ).run(auth.user.id, text, pinned ? 1 : 0, updated_at);

    return c.json({ text, pinned, updated_at });
  });

  return app;
}

export function createFeedRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/text', requireAuth(db, ['feed', 'full', 'mcp']), requireAdmin(), (c) => {
    const auth = c.get('auth');
    const reminderRows = db
      .prepare('SELECT * FROM reminders WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];
    const subscriptionRows = db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ?')
      .all(auth.user.id) as Record<string, unknown>[];
    const note = getQuickNote(db, auth.user.id);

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

    const pinnedNoteText = note.pinned ? note.text.trim() : '';
    let finalText = feed.text;
    if (pinnedNoteText) {
      const combined = feed.items.length > 0 ? `${pinnedNoteText} · ${feed.text}` : pinnedNoteText;
      finalText = combined.length > maxChars ? `${combined.slice(0, maxChars - 1)}…` : combined;
    }

    const format = c.req.query('format');
    const accept = c.req.header('accept') || '';
    if (format === 'text' || accept.includes('text/plain')) {
      const etag = computeWeakEtag(finalText);
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return c.body(null, 304, { ETag: etag, 'Cache-Control': 'no-store' });
      }
      return c.text(finalText, 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        ETag: etag,
      });
    }

    const payload = { ...feed, text: finalText, note };
    const etag = computeWeakEtag(
      JSON.stringify({ text: finalText, items: feed.items, note })
    );
    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304, { ETag: etag });
    }
    return c.body(JSON.stringify(payload), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      ETag: etag,
    });
  });

  return app;
}
