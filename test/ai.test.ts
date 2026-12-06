import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, candidateFoods, cleanEstimate, estimate } from '../src/server/ai.ts';
import { createApp } from '../src/server/app.ts';
import { Store } from '../src/server/store.ts';
import type { Food } from '../src/core/types.ts';

const food = (id: string, name: string, calories: number, baseAmount = 100, unit = 'g', source: Food['source'] = 'manual') =>
  ({ id, name, brand: null, barcode: null, baseAmount, unit, calories, protein: 10, carbs: 20, fat: 5, fiber: 1, source });

const foods = [
  food('egg', 'Egg, large', 72, 1, 'egg'),
  food('toast', 'Sourdough toast', 120, 1, 'slice'),
  food('milk', 'FAIRLIFE FAT FREE MILK', 80, 240),
  food('hidden', 'Egg salad import', 1, 100, 'g', 'import'),
];

test('candidates are saved foods sharing words with the description, not imported ones', () => {
  const picked = candidateFoods('2 eggs and toast', foods, [{ date: '2026-11-27', foodId: 'milk', amount: 1, unit: 'g', addedAt: 1 }]);
  assert.deepEqual(picked.map((f) => f.id), ['egg', 'toast', 'milk']);
  assert.match(buildPrompt('2 eggs', picked), /id egg: Egg, large, in egg; never eaten/);
  assert.doesNotMatch(buildPrompt('2 eggs', picked), /kcal/, "saved numbers aren't sent, so Claude's estimate is its own");
  const diary = [1, 2, 3].map((n) => ({ date: '2026-11-2' + n, foodId: 'milk', amount: 1, unit: 'g', addedAt: n }));
  assert.match(buildPrompt('milk', picked, diary), /FAIRLIFE FAT FREE MILK.*eaten 3 times, last 2026-11-23/);
});

test("matched items keep Claude's estimate with the saved numbers alongside; new ones keep the estimate", () => {
  const est = cleanEstimate({
    note: 'Assumed butter for cooking.',
    items: [
      { name: 'eggs', foodId: 'egg', amount: 2, unit: 'whatever', calories: 156, protein: 12.6, carbs: 1.1, fat: 10.6, fiber: 0 },
      { name: 'toast', foodId: 'toast', amount: 1, unit: 'slice', calories: -1, protein: 0, carbs: 0, fat: 0, fiber: 0 },
      { name: 'Butter', foodId: '', amount: 10, unit: 'g', calories: 71.7, protein: 0.1, carbs: 0, fat: 8.1, fiber: 0 },
      { name: 'ghost', foodId: 'nope', amount: 1, unit: 'g', calories: -5, protein: 0, carbs: 0, fat: 0, fiber: 0 },
      { name: '', foodId: '', amount: 1, unit: 'g', calories: 1, protein: 0, carbs: 0, fat: 0, fiber: 0 },
    ],
  }, new Map(foods.map((f) => [f.id, f])), 'haiku');
  assert.deepEqual(est.items, [
    {
      name: 'Egg, large', foodId: 'egg', amount: 2, unit: 'egg', calories: 156, protein: 12.6, carbs: 1.1, fat: 10.6, fiber: 0,
      saved: { calories: 144, protein: 20, carbs: 40, fat: 10, fiber: 2 },
    },
    {
      name: 'Sourdough toast', foodId: 'toast', amount: 1, unit: 'slice', calories: 120, protein: 10, carbs: 20, fat: 5, fiber: 1,
      saved: { calories: 120, protein: 10, carbs: 20, fat: 5, fiber: 1 },
    },
    { name: 'Butter', foodId: null, saved: null, amount: 10, unit: 'g', calories: 71.7, protein: 0.1, carbs: 0, fat: 8.1, fiber: 0 },
  ]);
  assert.equal(est.note, 'Assumed butter for cooking.');
});

test('the endpoint needs a token, checks input, and reports Claude errors', async () => {
  const store = new Store(':memory:');
  const token = store.addClient('phone');
  let seen = '';
  const app = createApp(store, {
    runClaude: async (model, _system, prompt) => {
      seen = `${model}|${prompt}`;
      if (prompt.includes('explode')) throw new Error("Claude isn't signed in on the server");
      return { note: '', items: [{ name: 'Apple', foodId: '', amount: 182, unit: 'g', calories: 95, protein: 0.5, carbs: 25, fat: 0.3, fiber: 4.4 }] };
    },
  });
  const post = (body: unknown, auth = true) => app.request('/api/ai/estimate', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  assert.equal((await post({ text: 'an apple' }, false)).status, 401);
  assert.equal((await post({ text: '' })).status, 400);
  const ok = await post({ text: 'an apple', model: 'opus' });
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { items: { name: string }[] }).items[0].name, 'Apple');
  assert.match(seen, /^opus\|What I ate: an apple/);
  const bad = await post({ text: 'explode', model: 'gpt' });
  assert.equal(bad.status, 502);
  assert.match(((await bad.json()) as { error: string }).error, /signed in/);
  assert.match(seen, /^haiku\|/, 'unknown models fall back to haiku');
});

test('estimate passes the candidates to Claude', async () => {
  let prompt = '';
  await estimate('toast', 'haiku', foods, [], async (_m, _s, p) => { prompt = p; return { note: '', items: [] }; });
  assert.match(prompt, /Sourdough toast/);
  assert.doesNotMatch(prompt, /import/);
});

test('a photo goes to Claude with optional words, and bad photos are refused', async () => {
  const store = new Store(':memory:');
  const token = store.addClient('phone');
  let seen: { prompt: string; photo?: { mediaType: string; data: string } } | null = null;
  const app = createApp(store, {
    runClaude: async (_m, _s, prompt, _schema, photo) => {
      seen = { prompt, photo };
      return { note: '', items: [{ name: 'Pizza', foodId: '', amount: 120, unit: 'g', calories: 300, protein: 12, carbs: 35, fat: 12, fiber: 2 }] };
    },
  });
  const post = (body: unknown) => app.request('/api/ai/estimate', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const photo = { mediaType: 'image/jpeg', data: 'aGVsbG8=' };
  assert.equal((await post({ photo })).status, 200, 'no words needed with a photo');
  assert.deepEqual(seen!.photo, photo);
  assert.match(seen!.prompt, /^What I ate is in the photo\.\n/);
  await post({ photo, text: 'two slices' });
  assert.match(seen!.prompt, /^What I ate is in the photo\. More about it: two slices/);
  assert.equal((await post({ photo: { mediaType: 'image/gif', data: 'aGVsbG8=' } })).status, 400);
  assert.equal((await post({ photo: { mediaType: 'image/jpeg', data: 'not base64!' } })).status, 400);
  assert.equal((await post({ photo: { mediaType: 'image/jpeg', data: 'A'.repeat(7_000_004) } })).status, 413);
  await post({ text: 'an apple' });
  assert.equal(seen!.photo, undefined);
});

test('replaced foods are never candidates or matches, and their eating history counts for the new version', async () => {
  const all = [
    { ...food('oldmilk', 'Fairlife milk', 80, 240), replacedBy: 'newmilk' },
    food('newmilk', 'Fairlife milk', 90, 240),
  ];
  const diary = [1, 2].map((n) => ({ date: `2026-11-0${n}`, foodId: 'oldmilk', amount: 240, unit: 'g', addedAt: n }));
  let prompt = '';
  const est = await estimate('milk', 'haiku', all, diary, async (_m, _s, p) => {
    prompt = p;
    return { note: '', items: [
      { name: 'milk', foodId: 'oldmilk', amount: 240, unit: 'g', calories: 85, protein: 13, carbs: 6, fat: 0, fiber: 0 },
      { name: 'milk', foodId: 'newmilk', amount: 240, unit: 'g', calories: 85, protein: 13, carbs: 6, fat: 0, fiber: 0 },
    ] };
  });
  assert.doesNotMatch(prompt, /oldmilk/);
  assert.match(prompt, /id newmilk: Fairlife milk, in g; eaten 2 times, last 2026-11-02/);
  assert.deepEqual(est.items.map((i) => i.foodId), [null, 'newmilk']);
});
