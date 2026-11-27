import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkImport, checkLegacy, convertLegacy, legacyUuid, type LegacyExport } from '../src/server/import.ts';
import { checkRow } from '../src/core/validate.ts';
import { Store } from '../src/server/store.ts';
import { TABLES, type Food, type RecurringOverride, type Settings } from '../src/core/types.ts';

const table = (columns: string[], rows: (string | number | null)[][]) => ({
  columns,
  rows: rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))),
});

/** A small export with every kind of row and the old app's quirks. */
function fixture(): LegacyExport {
  const tables = {
    food_items: table(
      ['id', 'name', 'brand', 'barcode', 'baseAmount', 'measurementType', 'calories', 'proteinG', 'carbsG', 'fatG', 'source', 'fiberG'],
      [
        [1, 'Egg', null, '0123', 1, 'egg', 72, 6.3, 0.4, 4.8, 'BARCODE', 0],
        [2, 'Oats', 'Quaker', null, 40, 'g', 150, 5, 27, 3, 'AI', 4],
        [3, 'Hidden', null, null, 100, 'g', 10, 0, 0, 0, 'IMPORT', 0],
        [4, 'Breakfast', null, null, 1, 'serving', 294, 11.3, 27.4, 7.8, 'RECIPE', 4],
        [5, 'Whey', null, null, 30, 'g', 120, 24, 3, 1.5, 'MANUAL', 0],
      ],
    ),
    diary_entries: table(['id', 'date', 'foodItemId', 'actualAmount', 'measurementType'], [
      [1, '2026-11-01', 1, 2, 'egg'],
      [2, '2026-11-01', 3, 50, 'g'],
      [3, '2026-11-03', 2, 60, 'g'],
    ]),
    recurring_entries: table(['id', 'foodItemId', 'actualAmount', 'measurementType', 'startDate', 'endDate', 'isActive'], [
      [1, 5, 30, 'g', '2026-11-01', '2026-11-04', 1],
      [2, 5, 60, 'g', '2026-11-05', null, 1],
      [3, 2, 40, 'g', '2026-11-01', null, 0],
    ]),
    recurring_entry_overrides: table(['id', 'recurringEntryId', 'date', 'overrideType', 'overrideAmount'], [
      [1, 1, '2026-11-02', 'SKIP', null],
      [2, 1, '2026-11-03', 'EDIT', 15],
      [3, 1, '2026-11-03', 'EDIT', 45], // duplicate for the same day: the last one counts
      [4, 2, '2026-11-06', 'SKIP', null],
    ]),
    recipe_ingredients: table(['id', 'recipeId', 'ingredientFoodItemId', 'amount', 'measurementType'], [
      [1, 4, 1, 2, 'egg'],
      [2, 4, 2, 40, 'g'],
    ]),
    weight_entries: table(['id', 'date', 'value', 'unit'], [[1, '2026-11-01', 180.4, 'LB']]),
  };
  return {
    format: 'simple-macro-tracking-backup',
    formatVersion: 1,
    exportedAt: '2026-11-27T17:51:06.295-05:00',
    databaseVersion: 4,
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.rows.length])),
    settings: {
      calorieGoal: 2100, proteinGoal: 140, carbsGoal: 0, fatGoal: 0, fiberGoal: 30, preferredWeightUnit: 'LB',
      graphShowWeight: true, graphShowCalories: true, graphShowMovingAverage: true, graphMovingAverageDays: 8,
      graphTimeRange: 'Y1', aiProviders: [{ id: 'x', type: 'GEMINI', model: '', enabled: true, hasApiKey: true }],
    },
    tables,
  };
}

test('converts every table, and every record passes validation', () => {
  const rows = convertLegacy(checkLegacy(fixture()));
  const count = (t: string) => rows.filter((r) => r.table === t).length;
  assert.deepEqual(Object.fromEntries(TABLES.map((t) => [t, count(t)])), {
    foods: 5, diary: 3, recurring: 3, overrides: 3, recipeIngredients: 2, weights: 1, settings: 1,
  });
  for (const r of rows) assert.equal(checkRow(r), null, JSON.stringify(r));

  const egg = rows.find((r) => r.id === legacyUuid('food_items', 1))!.data as Food;
  assert.deepEqual(egg, {
    name: 'Egg', brand: null, barcode: '0123', baseAmount: 1, unit: 'egg',
    calories: 72, protein: 6.3, carbs: 0.4, fat: 4.8, fiber: 0, source: 'barcode',
  });
  const dup = rows.filter((r) => r.table === 'overrides').map((r) => r.data as RecurringOverride)
    .find((o) => o.date === '2026-11-03')!;
  assert.equal(dup.amount, 45);
  const settings = rows.find((r) => r.table === 'settings')!.data as Settings;
  assert.equal(settings.goals.protein, 140);
  assert.equal(settings.graph.timeRange, 'Y1');
  assert.equal(settings.aiModel, 'haiku');
  assert.ok(!JSON.stringify(rows).includes('GEMINI'), 'old AI providers are not carried over');
});

test('day totals match the old app, recurring entries and overrides included', () => {
  const exp = fixture();
  const check = checkImport(exp, convertLegacy(exp), '2026-11-08');
  assert.equal(check.days, 8);
  assert.deepEqual(check.mismatches, []);
});

test('a conversion mistake shows up as a mismatch', () => {
  const exp = fixture();
  const rows = convertLegacy(exp);
  const egg = rows.find((r) => r.id === legacyUuid('food_items', 1))!;
  (egg.data as Food).calories = 70;
  const check = checkImport(exp, rows, '2026-11-08');
  assert.deepEqual(check.mismatches.map((m) => m.day), ['2026-11-01']);
});

test('importing twice changes nothing; a later edit in the app survives a re-import', () => {
  const store = new Store(':memory:');
  const rows = convertLegacy(fixture());
  assert.equal(store.apply(rows).applied, rows.length);
  assert.equal(store.apply(convertLegacy(fixture())).applied, 0);

  const edited = { ...rows[0], updatedAt: rows[0].updatedAt + 1000, data: { ...(rows[0].data as Food), name: 'Egg (large)' } };
  store.apply([edited]);
  const again = store.apply(convertLegacy(fixture()));
  assert.equal(again.applied, 0);
  assert.equal(again.stale.length, 1);
  assert.equal((store.all('foods').find((r) => r.id === rows[0].id)!.data as Food).name, 'Egg (large)');
  store.close();
});

test('rejects files it does not understand', () => {
  assert.throws(() => checkLegacy({ format: 'other' }), /not a Simple Macro Tracking export/);
  const short = fixture();
  short.counts.diary_entries = 99;
  assert.throws(() => checkLegacy(short), /diary_entries: 3 rows, counts says 99/);
  const extra = fixture();
  extra.tables.new_table = table(['id'], []);
  extra.counts.new_table = 0;
  assert.throws(() => checkLegacy(extra), /doesn't know: new_table/);
});

test('legacy ids become stable UUIDs', () => {
  assert.equal(legacyUuid('food_items', 1), legacyUuid('food_items', 1));
  assert.notEqual(legacyUuid('food_items', 1), legacyUuid('diary_entries', 1));
  assert.match(legacyUuid('food_items', 1), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
