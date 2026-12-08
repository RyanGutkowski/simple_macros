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

/** Is the food already part of a day before `today`: in the diary, or a recurring entry that started earlier? */
export function foodHasHistory(s: Snapshot, foodId: string, today: string): boolean {
  return s.list('diary').some((e) => e.foodId === foodId) ||
    s.list('recurring').some((r) => r.foodId === foodId && r.active && r.startDate < today);
}

const sameNumbers = (a: Food, b: Food) =>
  a.baseAmount === b.baseAmount && a.unit === b.unit && a.calories === b.calories && a.protein === b.protein &&
  a.carbs === b.carbs && a.fat === b.fat && a.fiber === b.fiber;

/**
 * Creates a food, or saves a change to one. Changing the numbers of a food that's already in the
 * diary doesn't rewrite those days: the change becomes a new food (the first write, so its id is
 * `writes[0].id`), and the old one is kept for those days and marked `replacedBy` it. Recurring
 * entries switch to the new food from `today`, recipes use it (and their totals update). A food
 * with no history, a name-only change, or an already-replaced food is changed in place.
 */
export function saveFood(s: Snapshot, id: string | null, food: Food, today = localToday()): Write[] {
  if (!id) return [put('foods', newId(), { ...food, replacedBy: null })];
  const old = s.get('foods', id);
  const replacedBy = old?.replacedBy ?? null;
  if (!old || replacedBy || sameNumbers(old, food) || !foodHasHistory(s, id, today)) {
    return [put('foods', id, { ...food, replacedBy }), ...refreshRecipes(s, id, id, food)];
  }
  const nid = newId();
  const out: Write[] = [put('foods', nid, { ...food, replacedBy: null }), put('foods', id, { ...old, replacedBy: nid })];
  for (const r of s.list('recurring')) {
    if (r.foodId !== id || !r.active || (r.endDate !== null && r.endDate < today)) continue;
    const { id: rid, ...entry } = r;
    if (r.startDate >= today) { out.push(put('recurring', rid, { ...entry, foodId: nid })); continue; }
    // Spans today: the old food until yesterday, the new one from today (with today's and later skips and edits).
    const next = newId();
    out.push(...endRecurringBefore(entry, rid, today), put('recurring', next, { ...entry, foodId: nid, startDate: today }));
    for (const { id: oid, ...o } of s.list('overrides')) {
      if (o.recurringId !== rid || o.date < today) continue;
      out.push(del('overrides', oid), put('overrides', overrideId(next, o.date), { ...o, recurringId: next }));
    }
  }
  return [...out, ...refreshRecipes(s, id, nid, food)];
}

/** One item of a meal to add: a saved food, optionally changed (`food`), or a new food (`foodId` null). */
export interface MealItem {
  foodId: string | null;
  /** The food's numbers to save first: a new food, or a change to the saved one. Null adds it as saved. */
  food: Food | null;
  amount: number;
}

/**
 * Adds a reviewed meal (the AI tab) to a day: saves each new or changed food (a change to a food
 * with history makes a new version, as in `saveFood`), then adds the amount of it. Entries keep
 * the meal's order.
 */
export function addMeal(s: Snapshot, date: string, items: MealItem[], today = localToday()): Write[] {
  const view = overlay(s);
  const out: Write[] = [];
  const apply = (w: Write[]) => { view.apply(w); out.push(...w); };
  for (const item of items) {
    let id = item.foodId;
    if (item.food) {
      const writes = saveFood(view, id, item.food, today);
      apply(writes);
      id = writes[0].id;
    }
    if (id) apply(addToDiary(view, date, id, item.amount));
  }
  const now = Date.now();
  let n = 0;
  return out.map((w) => (w.table === 'diary' && w.data ? { ...w, data: { ...(w.data as DiaryEntry), addedAt: now + n++ } } : w));
}

/** A snapshot with some writes applied on top, for actions that build on their own changes. */
function overlay(s: Snapshot): Snapshot & { apply(writes: Write[]): void } {
  const changed = new Map<string, Write>();
  const k = (table: string, id: string) => `${table}/${id}`;
  return {
    apply(writes) { for (const w of writes) changed.set(k(w.table, w.id), w); },
    get(table, id) {
      const w = changed.get(k(table, id));
      return w ? ((w.data ?? undefined) as never) : s.get(table, id);
    },
    list(table) {
      const out = [];
      for (const r of s.list(table)) {
        const w = changed.get(k(table, r.id));
        if (!w) out.push(r);
        else if (w.data) out.push({ ...w.data, id: r.id });
      }
      for (const w of changed.values()) {
        if (w.table === table && w.data && !s.get(table, w.id)) out.push({ ...w.data, id: w.id });
      }
      return out as never;
    },
  };
}

/** Recipes using food `id` now use `food` (saved as `nid`), and their totals follow. */
function refreshRecipes(s: Snapshot, id: string, nid: string, food: Food): Write[] {
  const out: Write[] = [];
  const recipes = new Set(s.list('recipeIngredients').filter((i) => i.foodId === id).map((i) => i.recipeId));
  for (const recipeId of recipes) {
    const recipe = s.get('foods', recipeId);
    if (!recipe) continue;
    let total = ZERO;
    for (const { id: iid, ...i } of ingredientsOf(s, recipeId)) {
      const f = i.foodId === id ? food : s.get('foods', i.foodId);
      if (f) total = add(total, scaled(f, i.amount));
      if (i.foodId === id && nid !== id) out.push(put('recipeIngredients', iid, { ...i, foodId: nid }));
    }
    out.push(put('foods', recipeId, { ...recipe, ...total }));
  }
  return out;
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

/**
 * How much of a food was added last time (the newest diary entry, by day and then by when it was
 * added), to start the amount at. Entries of an older version of the food count, if in the same unit.
 * Null when it was never added (a recipe never is: it adds its ingredients).
 */
export function lastAmount(s: Snapshot, foodId: string): number | null {
  const food = s.get('foods', foodId);
  if (!food) return null;
  let best: DiaryEntry | null = null;
  for (const e of s.list('diary')) {
    if (e.foodId !== foodId && s.get('foods', e.foodId)?.replacedBy !== foodId) continue;
    if (e.unit !== food.unit || !(e.amount > 0)) continue;
    if (!best || e.date > best.date || (e.date === best.date && e.addedAt > best.addedAt)) best = e;
  }
  return best ? best.amount : null;
}

/** When each food was last in the diary (for "recently used first"). */
export function lastUsed(diary: Iterable<DiaryEntry>): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of diary) if ((out.get(e.foodId) ?? '') < e.date) out.set(e.foodId, e.date);
  return out;
}

