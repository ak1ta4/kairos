import type { DatabaseSync } from '../sqlite.js';
import { Hono } from 'hono';
import { createTokenSchema } from '@kairos/shared';
import { generateOpaqueToken, hashToken, requireAuth, type AppEnv } from '../auth.js';
import { toApiTokenPublic } from '../db.js';

export function createTokensRoutes(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAuth(db, ['full']));

  app.get('/', (c) => {
    const auth = c.get('auth');
    const rows = db
      .prepare('SELECT * FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC')
      .all(auth.user.id) as Record<string, unknown>[];
    return c.json({ tokens: rows.map(toApiTokenPublic) });
  });

  app.post('/', async (c) => {
    const auth = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = createTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid token payload', details: parsed.error.flatten() }, 400);
    }

    const { name, scope } = parsed.data;
    if (scope === 'wol' && auth.user.role !== 'admin') {
      return c.json({ error: 'Forbidden: wol scope requires admin role' }, 403);
    }

    const rawToken = generateOpaqueToken(`krs_${scope}`);
    const prefix = rawToken.slice(0, 14);
    const tokenHash = hashToken(rawToken);
    const now = new Date().toISOString();

    const result = db
      .prepare(
        `INSERT INTO api_tokens (user_id, name, scope, prefix, token_hash, last_used_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(auth.user.id, name, scope, prefix, tokenHash, now);

    const created = db
      .prepare('SELECT * FROM api_tokens WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as Record<string, unknown>;

    return c.json(
      {
        api_token: toApiTokenPublic(created),
        token: rawToken,
      },
      201
    );
  });

  app.delete('/:id', (c) => {
    const auth = c.get('auth');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid token id' }, 400);
    }

    const result = db
      .prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?')
      .run(id, auth.user.id);
    if (Number(result.changes) === 0) {
      return c.json({ error: 'Token not found' }, 404);
    }

    return c.json({ ok: true });
  });

  return app;
}
