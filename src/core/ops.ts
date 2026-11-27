// What the app's actions change, as plain lists of writes. Pure, so the same rules run on any
// device (offline too) and are tested in Node. The PWA's store applies the writes and syncs them.
// Ported from the Android app: ItemActionSheet, RecurringRepository, RecipeRepository, and the
// food delete (which cascaded to everything using the food).

import { add, scaled, ZERO, type Macros, type WithId } from './macros.ts';
import {
  overrideId,
  type DiaryEntry, type Food, type RecipeIngredient, type RecurringEntry,
  type TableName, type TableTypes,
} from './types.ts';

/** One change: data to store, or null to delete. */
export interface Write<T extends TableName = TableName> {
  table: T;
  id: string;
  data: TableTypes[T] | null;
}

/** Read access to the live (not deleted) records. */
export interface Snapshot {
  get<T extends TableName>(table: T, id: string): TableTypes[T] | undefined;
  list<T extends TableName>(table: T): WithId<TableTypes[T]>[];
}

export const newId = (): string => crypto.randomUUID();

const put = <T extends TableName>(table: T, id: string, data: TableTypes[T]): Write => ({ table, id, data }) as Write;
const del = (table: TableName, id: string): Write => ({ table, id, data: null });

/**
 * Adds `amount` of a food to a day. A recipe adds one entry per ingredient instead, scaled to the
 * amount, so later edits to the recipe don't change past days.
 */
export function addToDiary(s: Snapshot, date: string, foodId: string, amount: number): Write[] {
  const food = s.get('foods', foodId);
  if (!food) return [];
  const now = Date.now();
  if (food.source !== 'recipe') {
    return [put('diary', newId(), { date, foodId, amount, unit: food.unit, addedAt: now })];
  }
  const k = food.baseAmount > 0 ? amount / food.baseAmount : 1;
  return ingredientsOf(s, foodId)
    .filter((i) => s.get('foods', i.foodId))
    .map((i, n) => put('diary', newId(), { date, foodId: i.foodId, amount: i.amount * k, unit: i.unit, addedAt: now + n }));
}

export function setDiaryAmount(s: Snapshot, entryId: string, amount: number): Write[] {
  const e = s.get('diary', entryId);
  return e ? [put('diary', entryId, { ...e, amount })] : [];
}

export function removeDiary(entryId: string): Write[] {
  return [del('diary', entryId)];
}

/** Adds a food to every day from `date` on. Not for recipes (they expand to several entries). */
export function addRecurring(s: Snapshot, date: string, foodId: string, amount: number): Write[] {
  const food = s.get('foods', foodId);
  if (!food || food.source === 'recipe') return [];
  return [put('recurring', newId(), { foodId, amount, unit: food.unit, startDate: date, endDate: null, active: true })];
}

/** "Remove for today only". */
export function skipRecurringDay(recurringId: string, date: string): Write[] {
  return [put('overrides', overrideId(recurringId, date), { recurringId, date, kind: 'skip', amount: null })];
}

/** "Edit for today only". */
export function editRecurringDay(recurringId: string, date: string, amount: number): Write[] {
  return [put('overrides', overrideId(recurringId, date), { recurringId, date, kind: 'edit', amount })];
}

/** Undo a day's skip or edit. */
export function clearRecurringDay(recurringId: string, date: string): Write[] {
  return [del('overrides', overrideId(recurringId, date))];
}

/** "Edit all future": the entry ends the day before, and a new one starts on `date`. */
export function editRecurringFuture(s: Snapshot, recurringId: string, date: string, amount: number): Write[] {
  const r = s.get('recurring', recurringId);
  if (!r) return [];
  const next: RecurringEntry = { foodId: r.foodId, amount, unit: r.unit, startDate: date, endDate: r.endDate, active: true };
  return [...endRecurringBefore(r, recurringId, date), put('recurring', newId(), next)];
}

/** "Remove all future": gone from `date` on; earlier days keep it. */
export function removeRecurringFuture(s: Snapshot, recurringId: string, date: string): Write[] {
  const r = s.get('recurring', recurringId);
  return r ? endRecurringBefore(r, recurringId, date) : [];
}

function endRecurringBefore(r: RecurringEntry, id: string, date: string): Write[] {
  if (date <= r.startDate) return [put('recurring', id, { ...r, active: false })];
  return [put('recurring', id, { ...r, endDate: addDays(date, -1) })];
}

/** A food and everything that uses it, as the old app's cascade did. */
export function deleteFood(s: Snapshot, foodId: string): Write[] {
  const out: Write[] = [del('foods', foodId)];
  for (const e of s.list('diary')) if (e.foodId === foodId) out.push(del('diary', e.id));
  const gone = new Set<string>();
  for (const r of s.list('recurring')) if (r.foodId === foodId) { gone.add(r.id); out.push(del('recurring', r.id)); }
  for (const o of s.list('overrides')) if (gone.has(o.recurringId)) out.push(del('overrides', o.id));
  for (const i of s.list('recipeIngredients')) {
    if (i.recipeId === foodId || i.foodId === foodId) out.push(del('recipeIngredients', i.id));
  }
  return out;
}

export function saveFood(id: string | null, food: Food): Write[] {
  return [put('foods', id ?? newId(), food)];
}

export function ingredientsOf(s: Snapshot, recipeId: string): WithId<RecipeIngredient>[] {
  return s.list('recipeIngredients').filter((i) => i.recipeId === recipeId);
}

export interface IngredientDraft {
  foodId: string;
  amount: number;
}

export function recipeMacros(s: Snapshot, ingredients: IngredientDraft[]): Macros {
  let total = ZERO;
  for (const d of ingredients) {
    const f = s.get('foods', d.foodId);
    if (f) total = add(total, scaled(f, d.amount));
  }
  return total;
}

/**
 * Creates or replaces a recipe. Its macros are the ingredients' totals and stand for `baseAmount`
 * of `unit` (e.g. 1 serving).
 */
export function saveRecipe(
  s: Snapshot,
  recipeId: string | null,
  recipe: { name: string; baseAmount: number; unit: string },
  ingredients: IngredientDraft[],
): Write[] {
  const id = recipeId ?? newId();
  const m = recipeMacros(s, ingredients);
  const out: Write[] = [put('foods', id, {
    name: recipe.name, brand: null, barcode: null, baseAmount: recipe.baseAmount, unit: recipe.unit,
    calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: m.fiber, source: 'recipe',
  })];
  if (recipeId) for (const i of ingredientsOf(s, recipeId)) out.push(del('recipeIngredients', i.id));
  for (const d of ingredients) {
    const f = s.get('foods', d.foodId);
    if (f) out.push(put('recipeIngredients', newId(), { recipeId: id, foodId: d.foodId, amount: d.amount, unit: f.unit }));
  }
  return out;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's date where the device is. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** When each food was last in the diary (for "recently used first"). */
export function lastUsed(diary: Iterable<DiaryEntry>): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of diary) if ((out.get(e.foodId) ?? '') < e.date) out.set(e.foodId, e.date);
  return out;
}

