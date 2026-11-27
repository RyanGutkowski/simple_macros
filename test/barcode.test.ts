import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foodFromOff } from '../src/server/barcode.ts';

test('uses per-serving values when the product has a serving size', () => {
  const f = foodFromOff('1', {
    product_name: 'Protein bar', brands: 'Acme', serving_quantity: 45,
    nutriments: { 'energy-kcal_serving': 190, proteins_serving: 20, carbohydrates_serving: 21, fat_serving: 6, fiber_serving: 4, 'energy-kcal_100g': 422 },
  });
  assert.deepEqual(f, { name: 'Protein bar', brand: 'Acme', barcode: '1', baseAmount: 45, unit: 'g', calories: 190, protein: 20, carbs: 21, fat: 6, fiber: 4, source: 'barcode' });
});

test('falls back to per 100 g, and fills gaps with 0', () => {
  const f = foodFromOff('2', { product_name: ' ', serving_quantity: '30', nutriments: { 'energy-kcal_100g': '350', proteins_100g: 12 } });
  assert.equal(f.name, 'Unknown Product');
  assert.equal(f.brand, null);
  assert.equal(f.baseAmount, 100);
  assert.equal(f.calories, 350);
  assert.equal(f.protein, 12);
  assert.equal(f.fat, 0);
});
