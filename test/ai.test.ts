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

test('candidates are every current saved food, word matches first, with their numbers', () => {
  const picked = candidateFoods('2 eggs and toast', foods, [{ date: '2026-11-27', foodId: 'milk', amount: 1, unit: 'g', addedAt: 1 }]);
  assert.deepEqual(picked.map((f) => f.id), ['egg', 'toast', 'milk']);
  assert.deepEqual(candidateFoods('', foods, []).map((f) => f.id).sort(), ['egg', 'milk', 'toast'], 'a photo without words still sees every food');
  assert.match(buildPrompt('2 eggs', picked), /id egg: Egg, large; per 1 egg: 72 kcal, P 10, C 20, F 5, fiber 1; never eaten/);
  const diary = [1, 2, 3].map((n) => ({ date: '2026-11-2' + n, foodId: 'milk', amount: 1, unit: 'g', addedAt: n }));
  assert.match(buildPrompt('milk', picked, diary), /FAIRLIFE FAT FREE MILK; per 240 g: .*eaten 3 times, last 2026-11-23/);
  const label = { ...food('bar', 'Protein bar', 200, 1, 'bar'), source: 'barcode' as const };
  assert.match(buildPrompt('bar', [label]), /Protein bar, label; per 1 bar/);
});

const item = (x: Record<string, unknown>) => ({
  name: 'x', brand: '', alternatives: [], foodId: '', action: 'new', reason: '', servingAmount: 100, servingUnit: 'g',
  calories: 100, protein: 1, carbs: 1, fat: 1, fiber: 0, amount: 100, amountUnit: x.servingUnit ?? 'g', ...x,
});

test('items come back as use, update or new, with the food serving apart from the amount eaten', () => {
  const recipe = { ...food('stew', 'Beef stew', 300, 1, 'bowl'), source: 'recipe' as const };
  const est = cleanEstimate({
    note: 'Assumed butter for cooking.',
    items: [
      // use: a match; Claude's numbers are per 2 eggs, rescaled to the food's 1-egg serving.
      item({ name: 'eggs', foodId: 'egg', action: 'use', reason: 'Your usual eggs.', servingAmount: 2, servingUnit: 'egg', calories: 146, protein: 20, carbs: 40, fat: 10, fiber: 2, amount: 2 }),
      // update: the saved toast is far off.
      item({ name: 'toast', foodId: 'toast', action: 'update', reason: 'Saved calories are too low for sourdough.', servingAmount: 1, servingUnit: 'slice', calories: 190, protein: 7, carbs: 36, fat: 1.5, fiber: 2, amount: 2 }),
      // update that isn't different enough: becomes use.
      item({ name: 'milk', foodId: 'milk', action: 'update', reason: 'tweak', servingAmount: 240, servingUnit: 'g', calories: 80.5, protein: 10, carbs: 20, fat: 5, fiber: 1, amount: 240 }),
      // a recipe is never updated.
      item({ name: 'stew', foodId: 'stew', action: 'update', servingAmount: 1, servingUnit: 'bowl', calories: 500, amount: 1 }),
      // new: a reusable serving, eaten amount apart.
      item({ name: 'Butter', reason: 'No butter saved.', servingAmount: 100, servingUnit: 'g', calories: 717, protein: 0.9, carbs: 0.1, fat: 81, fiber: 0, amount: 10 }),
      // a match in another unit can't be compared: used as saved, one serving.
      item({ name: 'milk', foodId: 'milk', action: 'update', servingAmount: 1, servingUnit: 'cup', calories: 200, amount: 1 }),
      // a count of servings converts to the unit; another unit is one serving.
      item({ name: 'Rice', servingAmount: 100, servingUnit: 'g', amount: 1.5, amountUnit: 'servings' }),
      item({ name: 'Oil', servingAmount: 1, servingUnit: 'tbsp', amount: 5, amountUnit: 'ml' }),
      item({ name: 'ghost', foodId: 'nope', calories: -5 }),
      item({ name: '' }),
    ],
  }, new Map([...foods, recipe].map((f) => [f.id, f])), 'haiku');
  assert.deepEqual(est.items.map((i) => [i.kind, i.foodId, i.serving, i.servingUnit, i.amount, i.calories]), [
    ['use', 'egg', 1, 'egg', 2, 73],
    ['update', 'toast', 1, 'slice', 2, 190],
    ['use', 'milk', 240, 'g', 240, 80.5],
    ['use', 'stew', 1, 'bowl', 1, 500],
    ['new', null, 100, 'g', 10, 717],
    ['use', 'milk', 240, 'g', 240, 80],
    ['new', null, 100, 'g', 150, 100],
    ['new', null, 1, 'tbsp', 1, 100],
  ]);
  assert.deepEqual(est.items[1].saved, { calories: 120, protein: 10, carbs: 20, fat: 5, fiber: 1 });
  assert.equal(est.items[1].reason, 'Saved calories are too low for sourdough.');
  assert.equal(est.items[0].reason, 'Your usual eggs.');
  assert.equal(est.items[2].reason, 'Matches your saved "FAIRLIFE FAT FREE MILK".', "a dropped update's reason doesn't stay");
  assert.equal(est.items[4].saved, null);
  assert.equal(est.items[0].brand, null);
  assert.equal(est.note, 'Assumed butter for cooking.');
});

test('a brand comes apart from the name, and near misses are real saved foods, at most two', () => {
  const est = cleanEstimate({ note: '', items: [item({
    name: 'Vermont white cheddar', brand: " Boar's Head ",
    alternatives: [
      { foodId: 'milk', why: 'not cheese' }, { foodId: 'nope', why: 'gone' }, { foodId: 'milk', why: 'again' },
      { foodId: 'egg', why: 'x' }, { foodId: 'toast', why: 'y' },
    ],
  })] }, new Map(foods.map((f) => [f.id, f])), 'haiku');
  assert.equal(est.items[0].name, 'Vermont white cheddar');
  assert.equal(est.items[0].brand, "Boar's Head");
  assert.deepEqual(est.items[0].alternatives, [{ foodId: 'milk', why: 'not cheese' }, { foodId: 'egg', why: 'x' }]);
});

test('the endpoint needs a token, checks input, and reports Claude errors', async () => {
  const store = new Store(':memory:');
  const token = store.addClient('phone');
  let seen = '';
  const app = createApp(store, {
    runClaude: async (model, _system, prompt) => {
      seen = `${model}|${prompt}`;
      if (prompt.includes('explode')) throw new Error("Claude isn't signed in on the server");
      return { note: '', items: [item({ name: 'Apple', calories: 52, amount: 182 })] };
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
      return { note: '', items: [item({ name: 'Pizza', calories: 250, amount: 120 })] };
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
      item({ name: 'milk', foodId: 'oldmilk', action: 'use', servingAmount: 240, amount: 240 }),
      item({ name: 'milk', foodId: 'newmilk', action: 'use', servingAmount: 240, amount: 240 }),
    ] };
  });
  assert.doesNotMatch(prompt, /oldmilk/);
  assert.match(prompt, /id newmilk: Fairlife milk; per 240 g: 90 kcal.*eaten 2 times, last 2026-11-02/);
  assert.deepEqual(est.items.map((i) => i.foodId), [null, 'newmilk']);
});
