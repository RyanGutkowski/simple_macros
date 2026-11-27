// Macro math and which recurring entries apply on a day. Ported from the Android app
// (DiaryViewModel, RecurringRepository, RecurringEntryDao.observeActiveForDate).

import type { DiaryEntry, Food, RecurringEntry, RecurringOverride } from './types.ts';

export interface Macros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

export const ZERO: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };

/** A food's macros for `amount` of its unit. A food with no base amount counts as nothing. */
export function scaled(food: Food, amount: number): Macros {
  const s = food.baseAmount > 0 ? amount / food.baseAmount : 0;
  return {
    calories: food.calories * s,
    protein: food.protein * s,
    carbs: food.carbs * s,
    fat: food.fat * s,
    fiber: food.fiber * s,
  };
}

export function add(a: Macros, b: Macros): Macros {
  return {
    calories: a.calories + b.calories,
    protein: a.protein + b.protein,
    carbs: a.carbs + b.carbs,
    fat: a.fat + b.fat,
    fiber: a.fiber + b.fiber,
  };
}

export type WithId<T> = T & { id: string };

/** Is the recurring entry on for this day? ISO dates compare correctly as strings. */
export function recurringCovers(entry: RecurringEntry, date: string): boolean {
  return entry.active && entry.startDate <= date && (entry.endDate === null || entry.endDate >= date);
}

export interface ResolvedRecurring {
  entry: WithId<RecurringEntry>;
  amount: number;
  override: WithId<RecurringOverride> | null;
}

/**
 * The recurring entries that show on `date`, with that day's amount. Skipped ones are left out.
 * `overrides` may hold any days; only this day's are used.
 */
export function resolveRecurring(
  date: string,
  recurring: Iterable<WithId<RecurringEntry>>,
  overrides: Iterable<WithId<RecurringOverride>>,
): ResolvedRecurring[] {
  const byEntry = new Map<string, WithId<RecurringOverride>>();
  for (const o of overrides) if (o.date === date) byEntry.set(o.recurringId, o);
  const out: ResolvedRecurring[] = [];
  for (const entry of recurring) {
    if (!recurringCovers(entry, date)) continue;
    const override = byEntry.get(entry.id) ?? null;
    if (override?.kind === 'skip') continue;
    const amount = override?.kind === 'edit' && override.amount !== null ? override.amount : entry.amount;
    out.push({ entry, amount, override });
  }
  return out;
}

export interface DayInput {
  foods: ReadonlyMap<string, Food>;
  /** Diary entries; any days, only `date`'s are counted. */
  diary: Iterable<DiaryEntry>;
  recurring: Iterable<WithId<RecurringEntry>>;
  overrides: Iterable<WithId<RecurringOverride>>;
}

/** Everything eaten on `date`: its diary entries plus its recurring entries. */
export function dayTotals(date: string, input: DayInput): Macros {
  let total = ZERO;
  for (const e of input.diary) {
    if (e.date !== date) continue;
    const food = input.foods.get(e.foodId);
    if (food) total = add(total, scaled(food, e.amount));
  }
  for (const r of resolveRecurring(date, input.recurring, input.overrides)) {
    const food = input.foods.get(r.entry.foodId);
    if (food) total = add(total, scaled(food, r.amount));
  }
  return total;
}
