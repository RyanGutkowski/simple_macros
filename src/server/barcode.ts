// Barcode lookup in Open Food Facts, done by the server so the page needs no outside access.
// Same rules as the Android app (FoodRepository.fetchByBarcode): per-serving values when the
// product has a serving size and per-serving calories, otherwise per 100 g.

import type { Food } from '../core/types.ts';

interface OffProduct {
  product_name?: string;
  brands?: string;
  serving_quantity?: number | string;
  nutriments?: Record<string, number | string | undefined>;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export function foodFromOff(barcode: string, p: OffProduct): Food {
  const n = p.nutriments ?? {};
  const serving = num(p.serving_quantity);
  const perServing = serving !== null && serving > 0 && num(n['energy-kcal_serving']) !== null;
  const pick = (key: string) => num(n[`${key}_${perServing ? 'serving' : '100g'}`]) ?? 0;
  return {
    name: p.product_name?.trim() || 'Unknown Product',
    brand: p.brands?.trim() || null,
    barcode,
    baseAmount: perServing ? serving! : 100,
    unit: 'g',
    calories: pick('energy-kcal'),
    protein: pick('proteins'),
    carbs: pick('carbohydrates'),
    fat: pick('fat'),
    fiber: pick('fiber'),
    source: 'barcode',
  };
}

export type BarcodeLookup = (barcode: string) => Promise<Food | null>;

export const lookupOpenFoodFacts: BarcodeLookup = async (barcode) => {
  const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(barcode)}.json`, {
    headers: { 'user-agent': 'macros/0.1 (personal macro tracker)' },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts answered ${res.status}`);
  const body = (await res.json()) as { status?: number; product?: OffProduct };
  return body.status === 1 && body.product ? foodFromOff(barcode, body.product) : null;
};
