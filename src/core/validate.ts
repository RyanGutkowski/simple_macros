// Checks a record from the network before it's stored. Returns null when it's fine, else why not.

import { TABLES, type Row, type TableName } from './types.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Check = (d: Record<string, unknown>) => string | null;

const str = (k: string, max = 500) => (d: Record<string, unknown>) =>
  typeof d[k] === 'string' && (d[k] as string).length <= max ? null : `${k} must be a string`;
const strOrNull = (k: string, max = 500) => (d: Record<string, unknown>) =>
  d[k] === null || (typeof d[k] === 'string' && (d[k] as string).length <= max) ? null : `${k} must be a string or null`;
const num = (k: string) => (d: Record<string, unknown>) =>
  typeof d[k] === 'number' && Number.isFinite(d[k]) ? null : `${k} must be a number`;
const numOrNull = (k: string) => (d: Record<string, unknown>) =>
  d[k] === null || (typeof d[k] === 'number' && Number.isFinite(d[k])) ? null : `${k} must be a number or null`;
const bool = (k: string) => (d: Record<string, unknown>) => (typeof d[k] === 'boolean' ? null : `${k} must be true or false`);
const date = (k: string) => (d: Record<string, unknown>) =>
  typeof d[k] === 'string' && DATE.test(d[k] as string) ? null : `${k} must be a YYYY-MM-DD date`;
const dateOrNull = (k: string) => (d: Record<string, unknown>) => (d[k] === null ? null : date(k)(d));
const oneOf = (k: string, values: readonly string[]) => (d: Record<string, unknown>) =>
  values.includes(d[k] as string) ? null : `${k} must be one of ${values.join(', ')}`;
const obj = (k: string) => (d: Record<string, unknown>) =>
  d[k] !== null && typeof d[k] === 'object' && !Array.isArray(d[k]) ? null : `${k} must be an object`;

const CHECKS: Record<TableName, Check[]> = {
  foods: [
    str('name'), strOrNull('brand'), strOrNull('barcode', 100), num('baseAmount'), str('unit', 50),
    num('calories'), num('protein'), num('carbs'), num('fat'), num('fiber'),
    oneOf('source', ['manual', 'barcode', 'ai', 'import', 'recipe']),
    (d) => (d.replacedBy === undefined ? null : strOrNull('replacedBy', 100)(d)),
  ],
  diary: [date('date'), str('foodId', 100), num('amount'), str('unit', 50), num('addedAt')],
  recurring: [str('foodId', 100), num('amount'), str('unit', 50), date('startDate'), dateOrNull('endDate'), bool('active')],
  overrides: [str('recurringId', 100), date('date'), oneOf('kind', ['skip', 'edit']), numOrNull('amount')],
  recipeIngredients: [str('recipeId', 100), str('foodId', 100), num('amount'), str('unit', 50)],
  weights: [date('date'), num('value'), oneOf('unit', ['lb', 'kg'])],
  settings: [obj('goals'), oneOf('weightUnit', ['lb', 'kg']), obj('graph'), oneOf('aiModel', ['haiku', 'sonnet', 'opus'])],
};

export function checkRow(row: unknown): string | null {
  if (row === null || typeof row !== 'object') return 'not an object';
  const r = row as Partial<Row> & Record<string, unknown>;
  if (!TABLES.includes(r.table as TableName)) return `unknown table ${String(r.table)}`;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 100) return 'bad id';
  if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt)) return 'bad updatedAt';
  if (typeof r.deleted !== 'boolean') return 'bad deleted';
  if (r.deleted) return r.data === null ? null : 'a deleted record has no data';
  if (r.data === null || typeof r.data !== 'object' || Array.isArray(r.data)) return 'missing data';
  for (const check of CHECKS[r.table as TableName]) {
    const err = check(r.data as unknown as Record<string, unknown>);
    if (err) return `${r.table} ${r.id}: ${err}`;
  }
  if (r.table === 'overrides') {
    const d = r.data as { recurringId: string; date: string };
    if (r.id !== `${d.recurringId}@${d.date}`) return `override id must be recurringId@date`;
  }
  return null;
}
