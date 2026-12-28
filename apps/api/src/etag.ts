import { createHash } from 'node:crypto';
import type { Context } from 'hono';

export function computeWeakEtag(payload: string): string {
  const hash = createHash('sha256').update(payload).digest('hex').slice(0, 16);
  return `W/"${hash}"`;
}

export function matchesIfNoneMatch(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = etag.replace(/^W\//, '');
  return ifNoneMatch
    .split(',')
    .map((part) => part.trim())
    .some((tag) => tag === '*' || tag === etag || tag === bare || `W/${tag}` === etag);
}

export function jsonWithEtag(c: Context, data: unknown, headers: Record<string, string> = {}) {
  const body = JSON.stringify(data);
  const etag = computeWeakEtag(body);
  if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
    return c.body(null, 304, { ETag: etag, ...headers });
  }
  return c.body(body, 200, {
    'Content-Type': 'application/json; charset=utf-8',
    ETag: etag,
    ...headers,
  });
}
