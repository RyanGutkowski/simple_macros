// The HTTP API. Everything under /api needs a client token (Authorization: Bearer ...), except
// /api/ping (the container's health check) and /api/version (what's deployed).

import { Hono } from 'hono';
import { checkRow } from '../core/validate.ts';
import type { Row } from '../core/types.ts';
import type { Store } from './store.ts';

export interface AppOptions {
  version?: Record<string, string>;
}

/** Most changes one sync request may push. */
export const MAX_PUSH = 5000;

type Env = { Variables: { client: string } };

export function createApp(store: Store, opts: AppOptions = {}): Hono<Env> {
  const app = new Hono<Env>();

  app.get('/api/ping', (c) => c.text('ok'));
  app.get('/api/version', (c) => c.json(opts.version ?? {}));

  app.use('/api/*', async (c, next) => {
    const auth = c.req.header('authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const client = token ? store.checkToken(token) : null;
    if (!client) return c.json({ error: 'not signed in' }, 401);
    c.set('client', client);
    await next();
  });

  /**
   * One sync round: push the client's outbox, then pull what changed since its cursor.
   * Body: { since: number, changes: Row[] }.
   * Reply: { cursor, more, rows, rejected: [{ id, table, reason }] }. `rows` includes stored
   * versions that won over a pushed change (they're newer); the client just upserts all of them.
   * When `more` is true, the client calls again with the new cursor (and no changes).
   */
  app.post('/api/sync', async (c) => {
    let body: { since?: unknown; changes?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'body must be JSON' }, 400);
    }
    const since = typeof body.since === 'number' && body.since >= 0 ? body.since : 0;
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (changes.length > MAX_PUSH) return c.json({ error: `at most ${MAX_PUSH} changes per request` }, 413);

    const valid: Row[] = [];
    const rejected: { id: unknown; table: unknown; reason: string }[] = [];
    for (const ch of changes) {
      const reason = checkRow(ch);
      if (reason) rejected.push({ id: (ch as Row)?.id, table: (ch as Row)?.table, reason });
      else valid.push(ch as Row);
    }
    const { stale } = store.apply(valid);
    const pulled = store.pull(since);
    // A stored version that beat a pushed change may be older than the cursor; send it anyway.
    const have = new Set(pulled.rows.map((r) => `${r.table}/${r.id}`));
    const rows = pulled.rows.concat(stale.filter((r) => !have.has(`${r.table}/${r.id}`)));
    return c.json({ cursor: pulled.cursor, more: pulled.more, rows, rejected });
  });

  return app;
}
