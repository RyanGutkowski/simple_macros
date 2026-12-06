// The data model, shared by the server and the PWA.
//
// Every record lives in one of these tables and syncs the same way: it has a string id (a random
// UUID for new records), the client time of its last change (`updatedAt`, ms since epoch, used for
// last-write-wins), and `deleted` (a tombstone, so deletes sync too). A deleted record has no data.

export const TABLES = [
  'foods',
  'diary',
  'recurring',
  'overrides',
  'recipeIngredients',
  'weights',
  'settings',
] as const;

export type TableName = (typeof TABLES)[number];

/** Where a food came from. `import` foods are hidden from the food list (as in the Android app). */
export type FoodSource = 'manual' | 'barcode' | 'ai' | 'import' | 'recipe';

export interface Food {
  name: string;
  brand: string | null;
  barcode: string | null;
  /** The amount the macros below are for, in `unit`. */
  baseAmount: number;
  /** "g", "oz", or a custom unit such as "taco" or "serving". */
  unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  source: FoodSource;
  /**
   * Set when the food's numbers were changed after it was already in the diary: the change became a
   * new food (this id), and this one stays as it was for the days already logged with it. A replaced
   * food is hidden from lists, search, barcode matches and AI matches. Missing on older records.
   */
  replacedBy?: string | null;
}

export interface DiaryEntry {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  foodId: string;
  amount: number;
  unit: string;
  /** When it was added (ms), to keep the day's entries in order. Imported entries use their old
   *  id, which keeps the old app's order and sorts before anything added since. */
  addedAt: number;
}

/** A food that shows up on every day from startDate to endDate (inclusive; null = no end). */
export interface RecurringEntry {
  foodId: string;
  amount: number;
  unit: string;
  startDate: string;
  endDate: string | null;
  active: boolean;
}

/**
 * Changes one recurring entry on one day: skip it, or use a different amount. There is at most one
 * per entry and day, so its id is always `overrideId(recurringId, date)`, which makes two devices
 * editing the same day land on the same record.
 */
export interface RecurringOverride {
  recurringId: string;
  date: string;
  kind: 'skip' | 'edit';
  /** Only for kind 'edit'. */
  amount: number | null;
}

/** One ingredient of a recipe. The recipe itself is a Food with source 'recipe'. */
export interface RecipeIngredient {
  recipeId: string;
  foodId: string;
  amount: number;
  unit: string;
}

export type WeightUnit = 'lb' | 'kg';

export interface Weight {
  date: string;
  value: number;
  unit: WeightUnit;
}

/** Claude model for AI entries: an alias the `claude` CLI resolves to the newest of that family. */
export type AiModel = 'haiku' | 'sonnet' | 'opus';

/** The one settings record, id SETTINGS_ID. */
export interface Settings {
  goals: { calories: number; protein: number; carbs: number; fat: number; fiber: number };
  weightUnit: WeightUnit;
  graph: {
    showWeight: boolean;
    showCalories: boolean;
    showMovingAverage: boolean;
    movingAverageDays: number;
    /** e.g. "M1", "M3", "Y1", "ALL" (the Android app's values). */
    timeRange: string;
  };
  aiModel: AiModel;
}

export const SETTINGS_ID = 'settings';

export interface TableTypes {
  foods: Food;
  diary: DiaryEntry;
  recurring: RecurringEntry;
  overrides: RecurringOverride;
  recipeIngredients: RecipeIngredient;
  weights: Weight;
  settings: Settings;
}

/** A record as it syncs. `data` is null exactly when `deleted` is true. */
export interface Row<T extends TableName = TableName> {
  table: T;
  id: string;
  updatedAt: number;
  deleted: boolean;
  data: TableTypes[T] | null;
}

export function overrideId(recurringId: string, date: string): string {
  return `${recurringId}@${date}`;
}

export const DEFAULT_SETTINGS: Settings = {
  goals: { calories: 2000, protein: 0, carbs: 0, fat: 0, fiber: 0 },
  weightUnit: 'lb',
  graph: { showWeight: true, showCalories: true, showMovingAverage: false, movingAverageDays: 7, timeRange: 'M3' },
  aiModel: 'haiku',
};
