// AI entries: Claude turns "2 scrambled eggs with butter and toast", or a photo of the meal (with
// optional words), into diary items. Runs
// `claude -p` (Claude Code, headless) with the Claude subscription's long-lived token
// (CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`), no tools, and a JSON schema for the answer.
//
// The user's own foods that look related are sent along (names and units, not their numbers), so
// Claude can say which one it is. Its numbers are always its own estimate; for a matched food the
// saved numbers come back too, and the app shows both so the person can keep theirs or take Claude's.
// Nothing is saved here: the app shows the items for review and saves them.

import { spawn } from 'node:child_process';
import { lastUsed } from '../core/ops.ts';
import type { AiModel, DiaryEntry, Food } from '../core/types.ts';
import type { WithId } from '../core/macros.ts';

export const AI_MODELS: AiModel[] = ['haiku', 'sonnet', 'opus'];

export interface ItemMacros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

/** One item as the app gets it: Claude's macros for `amount` of `unit`. */
export interface EstimateItem extends ItemMacros {
  name: string;
  /** A saved food Claude matched, or null for a new one. */
  foodId: string | null;
  /** For a matched food: its saved numbers for the same amount. */
  saved: ItemMacros | null;
  amount: number;
  unit: string;
}

export interface Estimate {
  items: EstimateItem[];
  note: string;
  model: AiModel;
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'note'],
  properties: {
    note: { type: 'string', description: 'One short sentence on assumptions made, or empty.' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'foodId', 'amount', 'unit', 'calories', 'protein', 'carbs', 'fat', 'fiber'],
        properties: {
          name: { type: 'string' },
          foodId: { type: 'string', description: 'id of the saved food used, or "" for a new food' },
          amount: { type: 'number' },
          unit: { type: 'string' },
          calories: { type: 'number' },
          protein: { type: 'number' },
          carbs: { type: 'number' },
          fat: { type: 'number' },
          fiber: { type: 'number' },
        },
      },
    },
  },
};

const SYSTEM = `You estimate nutrition for one person's food diary.
Split what they describe into separate foods (for example eggs, butter and toast are three items).
The user's saved foods that may match are listed with their id and unit. When one clearly is what
they ate, give its id as foodId and the amount in that food's unit. Otherwise set foodId to "" and
pick a sensible amount: grams for most foods, or a natural unit such as "slice" or "egg".
When several saved foods could fit (for example two kinds of milk), pick the one they eat most often,
unless the description says otherwise.
Calories and macros are always your own best estimate (typical USDA-style values, or a label's
numbers) for the amount eaten, rounded to one decimal, also for a saved food: the person compares
yours with what they saved. If the description gives no
amount, assume a typical single serving. Put any assumption in note, in one short sentence.
When there is a photo, find each food in it and estimate the amount from what you see (plate size,
utensils, packaging), and use the words, if any, for what the photo can't show. If the photo shows a
nutrition label or a package, use its numbers and serving size.`;

/** A photo of the meal, base64. */
export interface MealPhoto {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string;
}
export const PHOTO_TYPES: MealPhoto['mediaType'][] = ['image/jpeg', 'image/png', 'image/webp'];

/** Saved foods worth showing Claude: ones sharing words with the description, then recent ones. */
export function candidateFoods(text: string, foods: WithId<Food>[], diary: DiaryEntry[], max = 40): WithId<Food>[] {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 2) ?? []);
  const wanted = words(text);
  const used = lastUsed(withCurrentIds(diary, foods));
  const live = foods.filter((f) => f.source !== 'import' && !f.replacedBy);
  const scored = live
    .map((f) => {
      const have = words(`${f.name} ${f.brand ?? ''}`);
      let score = 0;
      for (const w of wanted) if (have.has(w) || [...have].some((h) => h.startsWith(w) || w.startsWith(h))) score++;
      return { f, score, last: used.get(f.id) ?? '' };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last));
  const picked = scored.slice(0, max).map((x) => x.f);
  if (picked.length < max) {
    const recent = live
      .filter((f) => !picked.includes(f) && used.has(f.id))
      .sort((a, b) => used.get(b.id)!.localeCompare(used.get(a.id)!))
      .slice(0, Math.min(15, max - picked.length));
    picked.push(...recent);
  }
  return picked;
}

/**
 * The diary with each entry's food as its newest version (replaced foods point at their
 * replacement), so "eaten 30 times" still counts after a food's numbers were changed.
 */
export function withCurrentIds(diary: DiaryEntry[], foods: WithId<Food>[]): DiaryEntry[] {
  const next = new Map(foods.filter((f) => f.replacedBy).map((f) => [f.id, f.replacedBy!]));
  if (!next.size) return diary;
  const current = (id: string) => {
    for (let n = 0; n < 50 && next.has(id); n++) id = next.get(id)!;
    return id;
  };
  return diary.map((e) => (next.has(e.foodId) ? { ...e, foodId: current(e.foodId) } : e));
}

export function buildPrompt(text: string, foods: WithId<Food>[], diary: DiaryEntry[] = [], photo = false): string {
  const times = new Map<string, number>();
  for (const e of diary) times.set(e.foodId, (times.get(e.foodId) ?? 0) + 1);
  const used = lastUsed(diary);
  const list = foods.map((f) =>
    `- id ${f.id}: ${f.name}${f.brand ? ` (${f.brand})` : ''}, in ${f.unit}` +
    (times.get(f.id) ? `; eaten ${times.get(f.id)} times, last ${used.get(f.id)}` : '; never eaten')).join('\n');
  const what = photo
    ? `What I ate is in the photo.${text.trim() ? ` More about it: ${text.trim()}` : ''}`
    : `What I ate: ${text.trim()}`;
  return `${what}\n\nMy saved foods that may match:\n${list || '(none)'}`;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : null);

/** Checks Claude's answer and ties matched items to real saved foods (with their saved numbers alongside). */
export function cleanEstimate(raw: unknown, foods: Map<string, Food>, model: AiModel): Estimate {
  const r = raw as { items?: unknown; note?: unknown };
  if (!r || !Array.isArray(r.items)) throw new Error('Claude returned no items');
  const items: EstimateItem[] = [];
  for (const x of r.items as Record<string, unknown>[]) {
    const amount = num(x.amount);
    if (!amount || typeof x.name !== 'string' || !x.name.trim()) continue;
    const food = typeof x.foodId === 'string' && x.foodId ? foods.get(x.foodId) : undefined;
    const m = [x.calories, x.protein, x.carbs, x.fat, x.fiber].map(num);
    const k = food && food.baseAmount > 0 ? amount / food.baseAmount : 0;
    const r1 = (v: number) => Math.round(v * k * 10) / 10;
    const saved = food
      ? { calories: r1(food.calories), protein: r1(food.protein), carbs: r1(food.carbs), fat: r1(food.fat), fiber: r1(food.fiber) }
      : null;
    if (m.some((v) => v === null)) {
      // No usable estimate of its own: a matched food can still go with its saved numbers.
      if (food) items.push({ name: food.name, foodId: x.foodId as string, saved, amount, unit: food.unit, ...saved! });
      continue;
    }
    items.push({
      name: food ? food.name : x.name.trim().slice(0, 120), foodId: food ? (x.foodId as string) : null, saved, amount,
      unit: food ? food.unit : typeof x.unit === 'string' && x.unit.trim() ? x.unit.trim().slice(0, 30) : 'g',
      calories: m[0]!, protein: m[1]!, carbs: m[2]!, fat: m[3]!, fiber: m[4]!,
    });
  }
  return { items, note: typeof r.note === 'string' ? r.note.slice(0, 300) : '', model };
}

export type ClaudeRunner = (model: AiModel, system: string, prompt: string, schema: object, photo?: MealPhoto) => Promise<unknown>;

/**
 * Runs `claude -p` and returns its structured output. The prompt goes in as a stream-json user
 * message, so a photo can go with it as an image block.
 */
export const runClaude: ClaudeRunner = (model, system, prompt, schema, photo) =>
  new Promise((resolve, reject) => {
    const bin = process.env.CLAUDE_BIN ?? 'claude';
    const child = spawn(bin, [
      '-p', '--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--json-schema', JSON.stringify(schema),
      '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--system-prompt', system,
    ], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Claude took too long (2 minutes)')); }, 120_000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`Claude isn't available on the server (${e.message})`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      // stream-json prints one JSON object per line; the answer is the last, of type "result".
      let res: { is_error?: boolean; result?: string; structured_output?: unknown } | undefined;
      for (const line of out.trim().split('\n').reverse()) {
        try {
          const o = JSON.parse(line);
          if (o?.type === 'result') { res = o; break; }
        } catch { /* not JSON */ }
      }
      if (res && !res.is_error && res.structured_output) return resolve(res.structured_output);
      const why = (res?.result || err || out).toString().trim().split('\n').slice(-1)[0] || `exit ${code}`;
      if (/log ?in|auth|token|401|unauthori/i.test(why)) return reject(new Error(`Claude isn't signed in on the server (${why})`));
      reject(new Error(`Claude failed: ${why.slice(0, 200)}`));
    });
    const content = [
      ...(photo ? [{ type: 'image', source: { type: 'base64', media_type: photo.mediaType, data: photo.data } }] : []),
      { type: 'text', text: prompt },
    ];
    child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  });

export async function estimate(
  text: string,
  model: AiModel,
  foods: WithId<Food>[],
  diary: DiaryEntry[],
  run: ClaudeRunner = runClaude,
  photo?: MealPhoto,
): Promise<Estimate> {
  const candidates = candidateFoods(text, foods, diary);
  const raw = await run(model, SYSTEM, buildPrompt(text, candidates, withCurrentIds(diary, foods), !!photo), SCHEMA, photo);
  return cleanEstimate(raw, new Map(foods.filter((f) => !f.replacedBy).map((f) => [f.id, f])), model);
}
