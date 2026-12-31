import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import { updatePreferencesSchema, type UserPreferences } from '@kairos/shared';
import { requireAuth, type AppEnv } from '../auth.js';
import { toUserPreferences } from '../db.js';

function dedupePreserveOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function getPreferences(db: DatabaseSync, userId: number): UserPreferences {
  const row = db
    .prepare('SELECT shortcut_order, pinned_shortcuts, updated_at FROM user_preferences WHERE user_id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  return toUserPreferences(row);
}

export function createPreferencesRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full', 'mcp']));

  app.get('/', (c) => {
    const auth = c.get('auth');
    return c.json(getPreferences(db, auth.user.id));
  });

  app.put('/', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = updatePreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid preferences payload', details: parsed.error.flatten() }, 400);
    }

    const existing = getPreferences(db, auth.user.id);
    const shortcutOrder =
      parsed.data.shortcut_order !== undefined
        ? dedupePreserveOrder(parsed.data.shortcut_order)
        : existing.shortcut_order;
    const pinnedShortcuts =
      parsed.data.pinned_shortcuts !== undefined
        ? dedupePreserveOrder(parsed.data.pinned_shortcuts)
        : existing.pinned_shortcuts;
    const updatedAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO user_preferences (user_id, shortcut_order, pinned_shortcuts, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         shortcut_order = excluded.shortcut_order,
         pinned_shortcuts = excluded.pinned_shortcuts,
         updated_at = excluded.updated_at`
    ).run(auth.user.id, JSON.stringify(shortcutOrder), JSON.stringify(pinnedShortcuts), updatedAt);

    const response: UserPreferences = {
      shortcut_order: shortcutOrder,
      pinned_shortcuts: pinnedShortcuts,
      updated_at: updatedAt,
    };
    return c.json(response);
  });

  return app;
}
