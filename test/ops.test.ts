import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMeal, addRecurring, lastAmount, addToDiary, deleteFood, saveFood, editRecurringDay, editRecurringFuture, removeRecurringFuture, saveRecipe,
  skipRecurringDay, clearRecurringDay, type Snapshot, type Write,
} from '../src/core/ops.ts';
import { dayTotals, type WithId } from '../src/core/macros.ts';
import type { Food, TableName, TableTypes } from '../src/core/types.ts';

/** An in-memory snapshot that applies writes, like the PWA's store. */
class Mem implements Snapshot {
  t = new Map<string, Map<string, unknown>>();
  get<T extends TableName>(table: T, id: string) {
    return this.t.get(table)?.get(id) as TableTypes[T] | undefined;
  }
  list<T extends TableName>(table: T) {
    return [...(this.t.get(table) ?? new Map()).entries()].map(([id, d]) => ({ ...(d as object), id })) as WithId<TableTypes[T]>[];
  }
  apply(ws: Write[]) {
    for (const w of ws) {
      if (!this.t.has(w.table)) this.t.set(w.table, new Map());
      if (w.data === null) this.t.get(w.table)!.delete(w.id);
      else this.t.get(w.table)!.set(w.id, w.data);
    }
    return ws;
  }
  total(date: string) {
    return dayTotals(date, {
      foods: new Map(this.list('foods').map((f) => [f.id, f])), diary: this.list('diary'),
      recurring: this.list('recurring'), overrides: this.list('overrides'),
    }).calories;
  }
}

const food = (name: string, calories: number, baseAmount = 100, unit = 'g'): Food => ({
  name, brand: null, barcode: null, baseAmount, unit, calories, protein: 0, carbs: 0, fat: 0, fiber: 0, source: 'manual',
});

function setup() {
  const s = new Mem();
  s.apply([
    { table: 'foods', id: 'oats', data: food('Oats', 380) },
    { table: 'foods', id: 'milk', data: food('Milk', 60, 100, 'ml') },
  ]);
  return s;
}

test('adding a food makes one diary entry in its unit', () => {
  const s = setup();
  const [w] = s.apply(addToDiary(s, '2026-11-27', 'oats', 50));
  const { addedAt, ...rest } = w.data as { addedAt: number };
  assert.deepEqual(rest, { date: '2026-11-27', foodId: 'oats', amount: 50, unit: 'g' });
  assert.ok(Math.abs(addedAt - Date.now()) < 5000);
  assert.equal(s.total('2026-11-27'), 190);
});

test('a recipe adds its ingredients, scaled; the recipe itself is never in the diary', () => {
  const s = setup();
  const [recipe] = s.apply(saveRecipe(s, null, { name: 'Porridge', baseAmount: 2, unit: 'serving' }, [
    { foodId: 'oats', amount: 80 }, { foodId: 'milk', amount: 300 },
  ]));
  assert.equal((recipe.data as Food).calories, 304 + 180);
  const added = s.apply(addToDiary(s, '2026-11-27', recipe.id, 1)); // one of two servings
  assert.deepEqual(added.map((w) => [(w.data as { foodId: string }).foodId, (w.data as { amount: number }).amount]), [['oats', 40], ['milk', 150]]);
  assert.equal(s.total('2026-11-27'), 242);
  assert.deepEqual(addRecurring(s, '2026-11-27', recipe.id, 1), [], 'no recurring recipes');
});

test('editing a recipe replaces its ingredients and recomputes macros', () => {
  const s = setup();
  const [recipe] = s.apply(saveRecipe(s, null, { name: 'P', baseAmount: 1, unit: 'serving' }, [{ foodId: 'oats', amount: 100 }]));
  s.apply(saveRecipe(s, recipe.id, { name: 'P2', baseAmount: 1, unit: 'serving' }, [{ foodId: 'milk', amount: 100 }]));
  assert.equal(s.list('recipeIngredients').length, 1);
  assert.equal(s.get('foods', recipe.id)!.calories, 60);
  assert.equal(s.get('foods', recipe.id)!.name, 'P2');
});

test('recurring: skip a day, edit a day, undo, edit future, remove future', () => {
  const s = setup();
  const [r] = s.apply(addRecurring(s, '2026-11-01', 'oats', 100));
  assert.equal(s.total('2026-10-31'), 0);
  assert.equal(s.total('2026-11-05'), 380);

  s.apply(skipRecurringDay(r.id, '2026-11-05'));
  assert.equal(s.total('2026-11-05'), 0);
  s.apply(editRecurringDay(r.id, '2026-11-05', 50)); // same override record, now an edit
  assert.equal(s.list('overrides').length, 1);
  assert.equal(s.total('2026-11-05'), 190);
  s.apply(clearRecurringDay(r.id, '2026-11-05'));
  assert.equal(s.total('2026-11-05'), 380);

  s.apply(editRecurringFuture(s, r.id, '2026-11-10', 200));
  assert.equal(s.total('2026-11-09'), 380);
  assert.equal(s.total('2026-11-10'), 760);
  assert.equal(s.total('2027-01-01'), 760);

  const second = s.list('recurring').find((x) => x.startDate === '2026-11-10')!;
  s.apply(removeRecurringFuture(s, second.id, '2026-11-20'));
  assert.equal(s.total('2026-11-19'), 760);
  assert.equal(s.total('2026-11-20'), 0);

  // Removing from its first day turns it off entirely.
  const [r2] = s.apply(addRecurring(s, '2026-12-01', 'milk', 100));
  s.apply(removeRecurringFuture(s, r2.id, '2026-12-01'));
  assert.equal(s.get('recurring', r2.id)!.active, false);
});

test('deleting a food takes its diary entries, recurring entries, overrides and recipe uses with it', () => {
  const s = setup();
  s.apply(addToDiary(s, '2026-11-27', 'oats', 50));
  s.apply(addToDiary(s, '2026-11-27', 'milk', 100));
  const [r] = s.apply(addRecurring(s, '2026-11-01', 'oats', 100));
  s.apply(skipRecurringDay(r.id, '2026-11-02'));
  s.apply(saveRecipe(s, null, { name: 'P', baseAmount: 1, unit: 'serving' }, [{ foodId: 'oats', amount: 10 }, { foodId: 'milk', amount: 10 }]));

  s.apply(deleteFood(s, 'oats'));
  assert.equal(s.get('foods', 'oats'), undefined);
  assert.deepEqual(s.list('diary').map((e) => e.foodId), ['milk']);
  assert.equal(s.list('recurring').length, 0);
  assert.equal(s.list('overrides').length, 0);
  assert.deepEqual(s.list('recipeIngredients').map((i) => i.foodId), ['milk']);
});

test("changing a logged food's numbers makes a new version; past days keep the old numbers", () => {
  const s = setup();
  s.apply(addToDiary(s, '2026-11-20', 'oats', 100));
  s.apply(addRecurring(s, '2026-11-25', 'milk', 100));
  s.apply(skipRecurringDay(s.list('recurring')[0].id, '2026-11-26'));
  s.apply(skipRecurringDay(s.list('recurring')[0].id, '2026-11-29'));
  const [recipe] = s.apply(saveRecipe(s, null, { name: 'Porridge', baseAmount: 1, unit: 'bowl' }, [{ foodId: 'milk', amount: 200 }]));
  const before = ['2026-11-20', '2026-11-25', '2026-11-26', '2026-11-28'].map((d) => s.total(d));

  const ws = s.apply(saveFood(s, 'oats', food('Oats', 400), '2026-11-28'));
  const oatsV2 = ws[0].id;
  assert.notEqual(oatsV2, 'oats');
  assert.equal(s.get('foods', 'oats')!.replacedBy, oatsV2);
  assert.equal(s.get('foods', 'oats')!.calories, 380, 'the old version is unchanged');
  assert.equal(s.total('2026-11-20'), before[0]);

  const [milk2] = s.apply(saveFood(s, 'milk', food('Milk', 70, 100, 'ml'), '2026-11-28'));
  assert.deepEqual(['2026-11-20', '2026-11-25', '2026-11-26'].map((d) => s.total(d)), before.slice(0, 3), 'days before today are as they were');
  assert.equal(s.total('2026-11-28'), 70, 'from today the recurring milk is the new version');
  assert.equal(s.total('2026-11-29'), 0, "a later day's skip moved with it");
  assert.equal(s.get('foods', recipe.id)!.calories, 140, "recipes use the new version and their totals follow");
  assert.equal(s.list('recipeIngredients')[0].foodId, milk2.id);

  // Adding from now on uses the new version.
  s.apply(addToDiary(s, '2026-11-28', oatsV2, 100));
  assert.equal(s.total('2026-11-28'), 470);
});

test('foods with no history, name-only changes and old versions change in place', () => {
  const s = setup();
  assert.equal(saveFood(s, 'oats', food('Oats', 400), '2026-11-28')[0].id, 'oats', 'never eaten');
  s.apply(addToDiary(s, '2026-11-20', 'oats', 100));
  assert.equal(saveFood(s, 'oats', food('Rolled oats', 380), '2026-11-28')[0].id, 'oats', 'same numbers');
  s.apply([{ table: 'foods', id: 'oats', data: { ...food('Oats', 380), replacedBy: 'oats2' } }]);
  const [w] = saveFood(s, 'oats', food('Oats', 390), '2026-11-28');
  assert.equal(w.id, 'oats');
  assert.equal((w.data as Food).replacedBy, 'oats2', 'still replaced');
});

test('a reviewed meal saves new and changed foods, then adds every item in order', () => {
  const s = new Mem();
  s.apply([
    { table: 'foods', id: 'naan', data: food('Garlic naan', 90, 1, 'piece') },
    { table: 'foods', id: 'rice', data: food('White rice', 130) },
    { table: 'foods', id: 'fresh', data: food('Dal', 120) },
    { table: 'diary', id: 'old', data: { date: '2026-12-01', foodId: 'naan', amount: 1, unit: 'piece', addedAt: 1 } },
  ]);
  const writes = s.apply(addMeal(s, '2026-12-08', [
    { foodId: 'rice', food: null, amount: 150 },
    { foodId: 'naan', food: food('Garlic naan', 262, 1, 'piece'), amount: 1 },
    { foodId: 'fresh', food: food('Dal', 115), amount: 200 },
    { foodId: null, food: food('Chicken tikka', 150), amount: 120 },
  ], '2026-12-08'));
  const naan = s.list('foods').find((f) => f.name === 'Garlic naan' && !f.replacedBy)!;
  assert.notEqual(naan.id, 'naan', 'naan was eaten before, so its update is a new version');
  assert.equal(s.get('foods', 'naan')!.replacedBy, naan.id);
  assert.equal(s.get('foods', 'fresh')!.calories, 115, 'a food never eaten is changed in place');
  const tikka = s.list('foods').find((f) => f.name === 'Chicken tikka')!;
  const day = s.list('diary').filter((e) => e.date === '2026-12-08').sort((a, b) => a.addedAt - b.addedAt);
  assert.deepEqual(day.map((e) => [e.foodId, e.amount]), [['rice', 150], [naan.id, 1], ['fresh', 200], [tikka.id, 120]]);
  assert.equal(s.total('2026-12-01'), 90, 'the day already logged keeps the old naan');
  assert.equal(s.total('2026-12-08'), 195 + 262 + 230 + 180);
  assert.equal(writes.filter((w) => w.table === 'foods').length, 4);
});

test('the amount added last time, newest day first, then newest added; older versions count', () => {
  const s = new Mem();
  const d = (id: string, date: string, foodId: string, amount: number, addedAt: number, unit = 'g') =>
    ({ table: 'diary' as const, id, data: { date, foodId, amount, unit, addedAt } });
  s.apply([
    { table: 'foods', id: 'milk', data: food('Milk', 42) },
    { table: 'foods', id: 'egg', data: food('Egg', 72, 1, 'egg') },
    { table: 'foods', id: 'oldmilk', data: { ...food('Milk', 40), replacedBy: 'milk' } },
  ]);
  assert.equal(lastAmount(s, 'milk'), null);
  s.apply([d('a', '2026-12-01', 'oldmilk', 300, 1)]);
  assert.equal(lastAmount(s, 'milk'), 300, "the old version's entry counts");
  s.apply([d('b', '2026-12-08', 'milk', 250, 5), d('c', '2026-12-08', 'milk', 200, 3), d('e', '2026-12-09', 'egg', 2, 9, 'egg')]);
  assert.equal(lastAmount(s, 'milk'), 250);
  s.apply([d('f', '2026-12-09', 'milk', 1, 10, 'cup')]);
  assert.equal(lastAmount(s, 'milk'), 250, 'an entry in another unit is skipped');
  assert.equal(lastAmount(s, 'egg'), 2);
});
