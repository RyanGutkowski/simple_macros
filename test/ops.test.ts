import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addRecurring, addToDiary, deleteFood, editRecurringDay, editRecurringFuture, removeRecurringFuture, saveRecipe,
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
