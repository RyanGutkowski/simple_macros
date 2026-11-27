// Imports the Android app's "Export All Data (JSON)" file (format simple-macro-tracking-backup v1).
//
// Old integer ids become UUIDs derived from table + id, so importing the same file twice gives the
// same records instead of duplicates. Every record gets the export's time as `updatedAt`, so any
// change made in the new app afterwards wins over a re-import.

import { createHash } from 'node:crypto';
import { dayTotals, ZERO, type Macros, type WithId } from '../core/macros.ts';
import {
  DEFAULT_SETTINGS, SETTINGS_ID, overrideId,
  type DiaryEntry, type Food, type FoodSource, type RecurringEntry, type RecurringOverride, type Row, type Settings,
} from '../core/types.ts';

type Cell = string | number | null;
type LegacyRow = Record<string, Cell>;

export interface LegacyExport {
  format: string;
  formatVersion: number;
  exportedAt: string;
  databaseVersion: number;
  counts: Record<string, number>;
  settings: Record<string, unknown>;
  tables: Record<string, { columns: string[]; rows: LegacyRow[] }>;
}

const LEGACY_TABLES = [
  'food_items', 'diary_entries', 'recurring_entries', 'recurring_entry_overrides', 'recipe_ingredients', 'weight_entries',
];

/** Throws with a readable reason when the file isn't an export this importer understands. */
export function checkLegacy(json: unknown): LegacyExport {
  const e = json as LegacyExport;
  if (!e || e.format !== 'simple-macro-tracking-backup') throw new Error('not a Simple Macro Tracking export');
  if (e.formatVersion !== 1) throw new Error(`unsupported export formatVersion ${e.formatVersion}`);
  if (e.databaseVersion !== 4) throw new Error(`unsupported database version ${e.databaseVersion} (expected 4)`);
  for (const t of LEGACY_TABLES) {
    if (!e.tables?.[t]) throw new Error(`export has no ${t} table`);
    if (e.tables[t].rows.length !== e.counts[t]) throw new Error(`${t}: ${e.tables[t].rows.length} rows, counts says ${e.counts[t]}`);
  }
  const extra = Object.keys(e.tables).filter((t) => !LEGACY_TABLES.includes(t));
  if (extra.length) throw new Error(`export has tables this importer doesn't know: ${extra.join(', ')}`);
  return e;
}

/** A stable UUID (version-5 layout) for an old row. */
export function legacyUuid(table: string, id: Cell): string {
  const h = createHash('sha1').update(`simple-macro-tracking:${table}:${id}`).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const n = (v: Cell): number => (typeof v === 'number' ? v : Number(v));
const s = (v: Cell): string => String(v);
const sOrNull = (v: Cell): string | null => (v === null ? null : String(v));

const SOURCES: Record<string, FoodSource> = {
  MANUAL: 'manual', BARCODE: 'barcode', AI: 'ai', IMPORT: 'import', RECIPE: 'recipe',
};

export function convertLegacy(exp: LegacyExport): Row[] {
  const t = exp.tables;
  const at = Date.parse(exp.exportedAt);
  if (!Number.isFinite(at)) throw new Error(`bad exportedAt ${exp.exportedAt}`);
  const food = (id: Cell) => legacyUuid('food_items', id);
  const rec = (id: Cell) => legacyUuid('recurring_entries', id);
  const row = <T extends Row['table']>(table: T, id: string, data: Row<T>['data']): Row =>
    ({ table, id, updatedAt: at, deleted: false, data }) as Row;

  const out: Row[] = [];

  for (const r of t.food_items.rows) {
    const source = SOURCES[s(r.source)];
    if (!source) throw new Error(`food ${r.id}: unknown source ${r.source}`);
    out.push(row('foods', food(r.id), {
      name: s(r.name), brand: sOrNull(r.brand), barcode: sOrNull(r.barcode),
      baseAmount: n(r.baseAmount), unit: s(r.measurementType),
      calories: n(r.calories), protein: n(r.proteinG), carbs: n(r.carbsG), fat: n(r.fatG), fiber: n(r.fiberG ?? 0),
      source,
    }));
  }
  for (const r of t.diary_entries.rows) {
    out.push(row('diary', legacyUuid('diary_entries', r.id), {
      date: s(r.date), foodId: food(r.foodItemId), amount: n(r.actualAmount), unit: s(r.measurementType),
      addedAt: n(r.id),
    }));
  }
  for (const r of t.recurring_entries.rows) {
    out.push(row('recurring', rec(r.id), {
      foodId: food(r.foodItemId), amount: n(r.actualAmount), unit: s(r.measurementType),
      startDate: s(r.startDate), endDate: sOrNull(r.endDate), active: n(r.isActive) === 1,
    }));
  }
  // The old app allowed several overrides for one entry and day and used the last one (highest id).
  // The new model keeps one per entry and day, so the last one wins here too.
  const overrides = new Map<string, Row>();
  for (const r of [...t.recurring_entry_overrides.rows].sort((a, b) => n(a.id) - n(b.id))) {
    const recurringId = rec(r.recurringEntryId);
    const date = s(r.date);
    const kind = s(r.overrideType) === 'SKIP' ? 'skip' : s(r.overrideType) === 'EDIT' ? 'edit' : null;
    if (!kind) throw new Error(`override ${r.id}: unknown type ${r.overrideType}`);
    const id = overrideId(recurringId, date);
    overrides.set(id, row('overrides', id, {
      recurringId, date, kind, amount: r.overrideAmount === null ? null : n(r.overrideAmount),
    }));
  }
  out.push(...overrides.values());
  for (const r of t.recipe_ingredients.rows) {
    out.push(row('recipeIngredients', legacyUuid('recipe_ingredients', r.id), {
      recipeId: food(r.recipeId), foodId: food(r.ingredientFoodItemId), amount: n(r.amount), unit: s(r.measurementType),
    }));
  }
  for (const r of t.weight_entries.rows) {
    out.push(row('weights', legacyUuid('weight_entries', r.id), {
      date: s(r.date), value: n(r.value), unit: s(r.unit) === 'KG' ? 'kg' : 'lb',
    }));
  }
  out.push(row('settings', SETTINGS_ID, convertSettings(exp.settings)));
  return out;
}

function convertSettings(x: Record<string, unknown>): Settings {
  const d = DEFAULT_SETTINGS;
  const num = (k: string, fallback: number) => (typeof x[k] === 'number' ? (x[k] as number) : fallback);
  const bool = (k: string, fallback: boolean) => (typeof x[k] === 'boolean' ? (x[k] as boolean) : fallback);
  return {
    goals: {
      calories: num('calorieGoal', d.goals.calories), protein: num('proteinGoal', d.goals.protein),
      carbs: num('carbsGoal', d.goals.carbs), fat: num('fatGoal', d.goals.fat), fiber: num('fiberGoal', d.goals.fiber),
    },
    weightUnit: x.preferredWeightUnit === 'KG' ? 'kg' : 'lb',
    graph: {
      showWeight: bool('graphShowWeight', d.graph.showWeight),
      showCalories: bool('graphShowCalories', d.graph.showCalories),
      showMovingAverage: bool('graphShowMovingAverage', d.graph.showMovingAverage),
      movingAverageDays: num('graphMovingAverageDays', d.graph.movingAverageDays),
      timeRange: typeof x.graphTimeRange === 'string' ? x.graphTimeRange : d.graph.timeRange,
    },
    aiModel: 'haiku',
  };
}

// ── Checking an import ────────────────────────────────────────────────────

/** Every day from `from` to `to` inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Per-day totals straight from the old tables, written separately from src/core on purpose, so it
 * checks the conversion and the new logic against the old app's rules.
 */
export function legacyDayTotals(exp: LegacyExport, days: string[]): Map<string, Macros> {
  const t = exp.tables;
  const foods = new Map(t.food_items.rows.map((f) => [f.id, f]));
  const add = (acc: Macros, f: LegacyRow, amount: number): Macros => {
    const k = n(f.baseAmount) > 0 ? amount / n(f.baseAmount) : 0;
    return {
      calories: acc.calories + n(f.calories) * k, protein: acc.protein + n(f.proteinG) * k,
      carbs: acc.carbs + n(f.carbsG) * k, fat: acc.fat + n(f.fatG) * k, fiber: acc.fiber + n(f.fiberG ?? 0) * k,
    };
  };
  const out = new Map<string, Macros>();
  for (const day of days) out.set(day, ZERO);
  for (const e of t.diary_entries.rows) {
    const day = s(e.date);
    if (out.has(day)) out.set(day, add(out.get(day)!, foods.get(e.foodItemId)!, n(e.actualAmount)));
  }
  const ovs = [...t.recurring_entry_overrides.rows].sort((a, b) => n(a.id) - n(b.id));
  for (const day of days) {
    const last = new Map<Cell, LegacyRow>();
    for (const o of ovs) if (s(o.date) === day) last.set(o.recurringEntryId, o);
    for (const r of t.recurring_entries.rows) {
      if (n(r.isActive) !== 1 || s(r.startDate) > day || (r.endDate !== null && s(r.endDate) < day)) continue;
      const o = last.get(r.id);
      if (o && o.overrideType === 'SKIP') continue;
      const amount = o && o.overrideAmount !== null ? n(o.overrideAmount) : n(r.actualAmount);
      out.set(day, add(out.get(day)!, foods.get(r.foodItemId)!, amount));
    }
  }
  return out;
}

export function newDayTotals(rows: Row[], days: string[]): Map<string, Macros> {
  const live = rows.filter((r) => !r.deleted);
  const of = <T>(table: string) => live.filter((r) => r.table === table).map((r) => ({ ...(r.data as T), id: r.id }));
  const foods = new Map(of<Food>('foods').map((f) => [f.id, f]));
  const diary = of<DiaryEntry>('diary');
  const byDay = new Map<string, DiaryEntry[]>();
  for (const e of diary) (byDay.get(e.date) ?? byDay.set(e.date, []).get(e.date)!).push(e);
  const recurring = of<RecurringEntry>('recurring') as WithId<RecurringEntry>[];
  const overrides = of<RecurringOverride>('overrides') as WithId<RecurringOverride>[];
  return new Map(days.map((d) => [d, dayTotals(d, { foods, diary: byDay.get(d) ?? [], recurring, overrides })]));
}

export interface ImportCheck {
  days: number;
  mismatches: { day: string; old: Macros; now: Macros }[];
  maxDiff: number;
}

/** Compares every day's totals from the first day with data through `today`. */
export function checkImport(exp: LegacyExport, imported: Row[], today: string): ImportCheck {
  const dates = [
    ...exp.tables.diary_entries.rows.map((r) => s(r.date)),
    ...exp.tables.recurring_entries.rows.map((r) => s(r.startDate)),
  ].sort();
  if (!dates.length) return { days: 0, mismatches: [], maxDiff: 0 };
  const last = [dates[dates.length - 1], today].sort()[1];
  const days = daysBetween(dates[0], last);
  const old = legacyDayTotals(exp, days);
  const now = newDayTotals(imported, days);
  const mismatches: ImportCheck['mismatches'] = [];
  let maxDiff = 0;
  for (const day of days) {
    const a = old.get(day)!, b = now.get(day)!;
    const diff = Math.max(...(Object.keys(a) as (keyof Macros)[]).map((k) => Math.abs(a[k] - b[k])));
    maxDiff = Math.max(maxDiff, diff);
    if (diff > 1e-6) mismatches.push({ day, old: a, now: b });
  }
  return { days: days.length, mismatches, maxDiff };
}
