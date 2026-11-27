import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { Store } from '../src/server/store.ts';
import type { Row, Weight } from '../src/core/types.ts';

function setup() {
  const store = new Store(':memory:');
  const token = store.addClient('test phone');
  const app = createApp(store);
  const sync = async (since: number, changes: unknown[] = [], auth = `Bearer ${token}`) => {
    const res = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify({ since, changes }),
    });
    return { status: res.status, body: (await res.json()) as { cursor: number; more: boolean; rows: Row[]; rejected: { reason: string }[] } };
  };
  return { store, app, sync };
}

const weight = (id: string, updatedAt: number, value: number): Row => ({
  table: 'weights', id, updatedAt, deleted: false, data: { date: '2026-11-27', value, unit: 'lb' },
});

test('ping and version need no token; sync does', async () => {
  const { app, sync } = setup();
  assert.equal((await app.request('/api/ping')).status, 200);
  assert.equal((await app.request('/api/version')).status, 200);
  assert.equal((await sync(0, [], '')).status, 401);
  assert.equal((await sync(0, [], 'Bearer nope')).status, 401);
});

test('push, then pull from a cursor', async () => {
  const { sync } = setup();
  const first = await sync(0, [weight('a', 1, 180), weight('b', 1, 181)]);
  assert.equal(first.status, 200);
  assert.equal(first.body.rows.length, 2);
  assert.equal(first.body.cursor, 2);

  const second = await sync(first.body.cursor, [weight('c', 1, 182)]);
  assert.deepEqual(second.body.rows.map((r) => r.id), ['c']);

  const fresh = await sync(0); // a new device gets everything
  assert.deepEqual(fresh.body.rows.map((r) => r.id).sort(), ['a', 'b', 'c']);
});

test('last write wins; the losing device gets the newer version back', async () => {
  const { sync } = setup();
  await sync(0, [weight('a', 100, 180)]);
  const { body } = await sync(5, [weight('a', 50, 999)]); // older edit made offline elsewhere
  assert.equal((body.rows.find((r) => r.id === 'a')!.data as Weight).value, 180);

  await sync(0, [weight('a', 200, 175)]);
  const all = await sync(0);
  assert.equal((all.body.rows.find((r) => r.id === 'a')!.data as Weight).value, 175);
});

test('deletes sync as tombstones', async () => {
  const { sync, store } = setup();
  const pushed = await sync(0, [weight('a', 1, 180)]);
  await sync(pushed.body.cursor, [{ table: 'weights', id: 'a', updatedAt: 2, deleted: true, data: null }]);
  const pulled = await sync(pushed.body.cursor);
  assert.deepEqual(pulled.body.rows.map((r) => [r.id, r.deleted]), [['a', true]]);
  assert.equal(store.all('weights').length, 0);
});

test('bad records are rejected one by one; good ones in the same push still apply', async () => {
  const { sync } = setup();
  const { body } = await sync(0, [
    weight('ok', 1, 180),
    { table: 'weights', id: 'bad', updatedAt: 1, deleted: false, data: { date: 'yesterday', value: 1, unit: 'lb' } },
    { table: 'nope', id: 'x', updatedAt: 1, deleted: false, data: {} },
    { table: 'overrides', id: 'wrong-id', updatedAt: 1, deleted: false, data: { recurringId: 'r', date: '2026-11-27', kind: 'skip', amount: null } },
  ]);
  assert.deepEqual(body.rows.map((r) => r.id), ['ok']);
  assert.equal(body.rejected.length, 3);
});

test('large pulls come in pages', async () => {
  const { store } = setup();
  store.apply(Array.from({ length: 12 }, (_, i) => weight(`w${i}`, 1, 180 + i)));
  const p1 = store.pull(0, 5);
  assert.equal(p1.rows.length, 5);
  assert.equal(p1.more, true);
  const p3 = store.pull(store.pull(p1.cursor, 5).cursor, 5);
  assert.equal(p3.rows.length, 2);
  assert.equal(p3.more, false);
});
