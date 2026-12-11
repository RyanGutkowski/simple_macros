// AI entries: Claude turns "2 scrambled eggs with butter and toast", or a photo of the meal (with
// optional words), into diary items. Runs
// `claude -p` (Claude Code, headless) with the Claude subscription's long-lived token
// (CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`), no tools, and a JSON schema for the answer.
//
// All of the user's current foods are sent along, with their numbers, so Claude can reuse one
// instead of making a duplicate, and say when a saved food's numbers look wrong ("update", with a
// reason). Each item comes back as use / update / new, with the serving the food is saved with
// kept apart from the amount eaten. Nothing is saved here: the app shows the items for review.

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

/**
 * What to do with an item's food: add a saved food as it is, add it after updating its numbers
 * (Claude thinks the saved ones are wrong), or save a new food.
 */
export type ItemKind = 'use' | 'update' | 'new';

/**
 * One item as the app gets it. The food side is per serving (`serving` of `servingUnit`, which is
 * what's saved to the foods); the diary side is `amount` of that same unit, eaten today.
 */
export interface EstimateItem extends ItemMacros {
  /** Claude's name for it (a new food is saved under this name), without the brand. */
  name: string;
  /** The brand, when a package or the words show one (a new food is saved with it). */
  brand: string | null;
  /** Saved foods Claude considered and rejected for this item, with why: one tap uses one instead. */
  alternatives: Alternative[];
  kind: ItemKind;
  /** Why this food: the match, the update, or why it's new. */
  reason: string;
  /** The saved food matched, or null for a new one. */
  foodId: string | null;
  /** The food's serving: a matched food's base amount and unit, or the one Claude chose for a new food. */
  serving: number;
  servingUnit: string;
  /** For a matched food: its saved numbers per serving (Claude's are the fields above). */
  saved: ItemMacros | null;
  /** How much was eaten, in `servingUnit`. */
  amount: number;
}

export interface Alternative {
  foodId: string;
  why: string;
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
        required: ['name', 'brand', 'foodId', 'action', 'alternatives', 'reason', 'servingAmount', 'servingUnit', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'amount', 'amountUnit'],
        properties: {
          name: { type: 'string', description: 'Plain, reusable food name, without the brand' },
          brand: { type: 'string', description: 'Brand if a package or the words show one, else ""' },
          alternatives: {
            type: 'array',
            description: 'Saved foods considered and rejected for this item (at most 2), or empty',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['foodId', 'why'],
              properties: {
                foodId: { type: 'string' },
                why: { type: 'string', description: 'A few words on why it is not this one' },
              },
            },
          },
          foodId: { type: 'string', description: 'id of the saved food used, or "" for a new food' },
          action: { type: 'string', enum: ['use', 'update', 'new'] },
          reason: { type: 'string', description: 'One short sentence: why this saved food, why its numbers need updating, or why it is new' },
          servingAmount: { type: 'number', description: 'The serving the numbers are for; a saved food\'s own base amount' },
          servingUnit: { type: 'string', description: 'Unit of the serving; a saved food\'s own unit' },
          calories: { type: 'number', description: 'Per serving' },
          protein: { type: 'number', description: 'Per serving' },
          carbs: { type: 'number', description: 'Per serving' },
          fat: { type: 'number', description: 'Per serving' },
          fiber: { type: 'number', description: 'Per serving' },
          amount: { type: 'number', description: 'How much was eaten, in amountUnit (not a count of servings)' },
          amountUnit: { type: 'string', description: 'Same as servingUnit' },
        },
      },
    },
  },
};

const SYSTEM = `You estimate nutrition for one person's food diary, and keep their saved foods tidy.
Split what they ate into separate base foods (for example eggs, butter and toast are three items).
Their saved foods are listed with id, the serving their numbers are for, and those numbers.

For each item choose an action:
- "use": a saved food is what they ate and its numbers are about right. Give its id as foodId.
  Reuse a saved food whenever it is the same food, so the list doesn't fill with duplicates: a
  generic saved food ("green beans") fits a plain version of it, and spelling, brand-less wording
  or capitals don't matter. A similar but different dish (tikka masala vs butter chicken) is not
  the same food. When several fit, pick the one eaten most often unless the words say otherwise.
- "update": a saved food is what they ate, but its numbers are clearly wrong: calories that don't
  fit its macros (4/4/9 kcal per g), or more than about 20% off typical values for that serving.
  Don't update a food whose numbers came from a label (marked "label") unless this photo shows a
  different label. Updating is rare; small differences are not worth it.
- "new": nothing saved fits. Name it as a plain, reusable food ("Chicken breast, grilled",
  "White rice, cooked"), not as this meal.

name is the food without its brand; put a brand shown on a package or in the words in brand
("Vermont white cheddar" and "Boar's Head"), else brand is "".

alternatives are saved foods that came close but you rejected for this item, at most 2, each with
a few words on why it isn't the one ("hatch chile variety, not plain"). Only real near misses: the
same kind of food in another variety, brand or preparation. Leave it empty when nothing came close.
The person can pick one instead with one tap, so this is how they catch a match you missed.

reason is one short sentence the person reads: for "use" what made it a match, for "update" what
is wrong with the saved numbers and what yours are based on, for "new" why nothing saved fits.

servingAmount and servingUnit are the serving the food is saved with, and calories to fiber are
your own estimate for that serving (typical USDA-style values, or a label's), rounded to one
decimal. For a saved food use its serving exactly. For a new food choose a reusable serving, not
what was eaten: 100 g for foods measured by weight, or 1 of a natural unit ("slice", "egg",
"piece", "cup") for foods counted that way, or a label's serving size.
amount is how much they ate, in amountUnit, which is always the same unit as servingUnit. It is
not a number of servings: 5 g of butter with a 100 g serving is amount 5, amountUnit "g"; a
240 g glass of milk with a 240 g serving is 240; 2 eggs with a 1 egg serving is 2.

If the description gives no amount, assume a typical single serving. Put any assumption in note, in
one short sentence. When there is a photo, find each food in it and estimate the amount from what
you see (plate size, utensils, packaging), and use the words, if any, for what the photo can't show.
If the photo shows a nutrition label or a package, use its numbers and serving size.`;

/** A photo of the meal, base64. */
export interface MealPhoto {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string;
}
export const PHOTO_TYPES: MealPhoto['mediaType'][] = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Saved foods to show Claude: every current one (not imported, not replaced), those sharing words
 * with the description first, then by when they were last eaten. All of them, because a photo
 * without words has nothing to search by, and Claude can only reuse a food it sees.
 */
export function candidateFoods(text: string, foods: WithId<Food>[], diary: DiaryEntry[], max = 800): WithId<Food>[] {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 2) ?? []);
  const wanted = words(text);
  const used = lastUsed(withCurrentIds(diary, foods));
  return foods
    .filter((f) => f.source !== 'import' && !f.replacedBy)
    .map((f) => {
      const have = words(`${f.name} ${f.brand ?? ''}`);
      let score = 0;
      for (const w of wanted) if (have.has(w) || [...have].some((h) => h.startsWith(w) || w.startsWith(h))) score++;
      return { f, score, last: used.get(f.id) ?? '' };
    })
    .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last) || a.f.name.localeCompare(b.f.name))
    .slice(0, max)
    .map((x) => x.f);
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

const r1 = (v: number) => Math.round(v * 10) / 10;

export function buildPrompt(text: string, foods: WithId<Food>[], diary: DiaryEntry[] = [], photo = false): string {
  const times = new Map<string, number>();
  for (const e of diary) times.set(e.foodId, (times.get(e.foodId) ?? 0) + 1);
  const used = lastUsed(diary);
  const list = foods.map((f) =>
    `- id ${f.id}: ${f.name}${f.brand ? ` (${f.brand})` : ''}` +
    `${f.source === 'barcode' ? ', label' : f.source === 'recipe' ? ', recipe' : ''}; ` +
    `per ${r1(f.baseAmount)} ${f.unit}: ${r1(f.calories)} kcal, P ${r1(f.protein)}, C ${r1(f.carbs)}, F ${r1(f.fat)}, fiber ${r1(f.fiber)}; ` +
    (times.get(f.id) ? `eaten ${times.get(f.id)} times, last ${used.get(f.id)}` : 'never eaten')).join('\n');
  const what = photo
    ? `What I ate is in the photo.${text.trim() ? ` More about it: ${text.trim()}` : ''}`
    : `What I ate: ${text.trim()}`;
  return `${what}\n\nMy saved foods:\n${list || '(none)'}`;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : null);

const MACROS = ['calories', 'protein', 'carbs', 'fat', 'fiber'] as const;

/** Do two sets of numbers for the same serving differ enough to be worth a new version? */
export function differs(a: ItemMacros, b: ItemMacros): boolean {
  return MACROS.some((m) => Math.abs(a[m] - b[m]) > Math.max(1, 0.05 * Math.max(a[m], b[m])));
}

/**
 * How much was eaten, in the serving's unit. A unit of "serving(s)" is a count of servings, and
 * converts; any other unit that isn't the serving's can't be trusted, so it's one serving.
 */
function eaten(x: Record<string, unknown>): number | null {
  const amount = num(x.amount);
  const serving = num(x.servingAmount);
  const unit = typeof x.amountUnit === 'string' ? x.amountUnit.trim().toLowerCase() : '';
  const servingUnit = typeof x.servingUnit === 'string' ? x.servingUnit.trim().toLowerCase() : '';
  if (!amount || !unit || unit === servingUnit || !serving) return amount;
  if (/^servings?$/.test(unit)) return r1(amount * serving);
  return serving;
}

/**
 * Checks Claude's answer and ties matched items to real saved foods. A matched food keeps its own
 * serving and unit (Claude's numbers are rescaled to that serving); an update that isn't really
 * different, or of a recipe (whose numbers come from its ingredients), becomes a plain use.
 */
export function cleanEstimate(raw: unknown, foods: Map<string, Food>, model: AiModel): Estimate {
  const r = raw as { items?: unknown; note?: unknown };
  if (!r || !Array.isArray(r.items)) throw new Error('Claude returned no items');
  const items: EstimateItem[] = [];
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  for (const x of r.items as Record<string, unknown>[]) {
    const name = text(x.name, 120);
    let amount = eaten(x);
    if (!amount || !name) continue;
    const food = typeof x.foodId === 'string' && x.foodId ? foods.get(x.foodId) : undefined;
    const brand = text(x.brand, 80) || null;
    const alternatives: Alternative[] = [];
    for (const a of Array.isArray(x.alternatives) ? (x.alternatives as Record<string, unknown>[]) : []) {
      const id = typeof a?.foodId === 'string' ? a.foodId : '';
      if (!foods.has(id) || foods.get(id)!.source === 'import' || id === x.foodId || alternatives.some((b) => b.foodId === id) || alternatives.length >= 2) continue;
      alternatives.push({ foodId: id, why: text(a.why, 120) });
    }
    let serving = num(x.servingAmount);
    let servingUnit = text(x.servingUnit, 30);
    const m = MACROS.map((k) => num(x[k]));
    let reason = text(x.reason, 240);

    if (!food) {
      if (m.some((v) => v === null)) continue;
      if (!serving) { serving = amount; servingUnit ||= text(x.unit, 30) || 'g'; }
      items.push({
        name, brand, alternatives, kind: 'new', reason: reason || 'No saved food matches.', foodId: null,
        serving, servingUnit: servingUnit || 'g', saved: null, amount,
        calories: m[0]!, protein: m[1]!, carbs: m[2]!, fat: m[3]!, fiber: m[4]!,
      });
      continue;
    }

    const saved: ItemMacros = { calories: food.calories, protein: food.protein, carbs: food.carbs, fat: food.fat, fiber: food.fiber };
    // Claude's numbers only compare when they're in the food's own unit; rescale to its serving.
    const sameUnit = !servingUnit || servingUnit.toLowerCase() === food.unit.toLowerCase();
    const k = sameUnit && serving ? food.baseAmount / serving : 0;
    let mine: ItemMacros = saved;
    if (k > 0 && m.every((v) => v !== null)) {
      mine = { calories: r1(m[0]! * k), protein: r1(m[1]! * k), carbs: r1(m[2]! * k), fat: r1(m[3]! * k), fiber: r1(m[4]! * k) };
    }
    if (!sameUnit) amount = food.baseAmount;
    let kind: ItemKind = x.action === 'update' ? 'update' : 'use';
    if (kind === 'update' && (food.source === 'recipe' || !differs(mine, saved))) {
      kind = 'use';
      reason = '';
    }
    items.push({
      name, brand, alternatives, kind, foodId: x.foodId as string,
      reason: reason || (kind === 'update' ? "Claude's estimate differs from the saved numbers." : `Matches your saved "${food.name}".`),
      serving: food.baseAmount, servingUnit: food.unit, saved, amount, ...mine,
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
