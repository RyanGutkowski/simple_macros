// Adding food, as in the old app: the diary's + opens the food list ("Add Food to Diary"); picking a
// food asks how much. The list's + opens the add sheet with BARCODE / MANUAL / AI tabs; a food made
// there goes straight to "how much".

import { useState } from 'react';
import type { AiModel, Food } from '../../core/types.ts';
import { addToDiary, saveFood, type Snapshot, type Write } from '../../core/ops.ts';
import { estimateMeal, type EstimateItem } from '../api.ts';
import { store } from '../store.ts';
import { longDate, num, parsePositive, useSettings } from '../util.ts';
import { FoodFields } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch } from './FoodPicker.tsx';
import { Icon } from './icons.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { ScannerPanel } from './Scanner.tsx';
import { FloatField, Sheet } from './Sheet.tsx';

/** Full-screen food list for adding to `date`. */
export function AddFlow(props: { date: string; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [amountFor, setAmountFor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const foods = useFoodSearch(query, 'recent');

  return (
    <div className="overlay">
      <div className="overlay-head">
        <button className="icon" onClick={props.onClose} aria-label="Back">←</button>
        <h2>Add Food to Diary</h2>
        <span className="muted small">{longDate(props.date)}</span>
      </div>
      <div className="screen">
        <SearchBar query={query} setQuery={setQuery} />
        <FoodList foods={foods} onPick={(f) => setAmountFor(f.id)} />
      </div>
      <button className="fab" onClick={() => setAdding(true)} aria-label="New food"><Icon name="plus" size={30} /></button>
      {adding && <AddFoodSheet date={props.date} onClose={() => setAdding(false)} onFood={(id) => { setAdding(false); setAmountFor(id); }} onAdded={props.onClose} />}
      {amountFor && <ItemSheet foodId={amountFor} date={props.date} onClose={() => setAmountFor(null)} onAdded={props.onClose} />}
    </div>
  );
}

type Tab = 'barcode' | 'manual' | 'ai';

/** The BARCODE / MANUAL / AI sheet. Opens on Manual, like the old app. */
export function AddFoodSheet(props: {
  /** Day the AI tab adds to. */
  date: string;
  onClose: () => void;
  /** A food was made (Manual) or found (Barcode): ask how much. */
  onFood: (id: string) => void;
  /** The AI tab added its items to the diary. */
  onAdded: () => void;
}) {
  const [tab, setTab] = useState<Tab>('manual');
  const [prefill, setPrefill] = useState<{ initial: Partial<Food>; note: string } | null>(null);

  return (
    <Sheet onClose={props.onClose} tall flush>
      <div className="tabs">
        {(['barcode', 'manual', 'ai'] as const).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'ai' ? 'AI' : t}</button>
        ))}
      </div>
      <div className="tab-body">
        {tab === 'barcode' && (
          <ScannerPanel
            onFood={props.onFood}
            onNew={(initial, note) => { setPrefill({ initial, note }); setTab('manual'); }}
          />
        )}
        {tab === 'manual' && (
          <div className="pad">
            <FoodFields key={prefill?.initial.barcode ?? 'blank'} initial={prefill?.initial} note={prefill?.note} onSaved={props.onFood} />
          </div>
        )}
        {tab === 'ai' && <AiPanel date={props.date} onAdded={props.onAdded} />}
      </div>
    </Sheet>
  );
}

const MODELS: { id: AiModel; label: string }[] = [
  { id: 'haiku', label: 'Haiku' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
];

interface Draft {
  item: EstimateItem;
  amount: string;
}

/**
 * Describe a meal for Claude. The model starts at the one in Settings and can be changed for this
 * one estimate (a bigger model for a tricky meal) without changing the setting. The items come back
 * for review: change an amount or drop an item, then add them all to the day. Items Claude matched
 * to a saved food use it; new ones are saved as foods (source AI) so they can be picked next time.
 */
function AiPanel(props: { date: string; onAdded: () => void }) {
  const settings = useSettings();
  const [model, setModel] = useState<AiModel>(settings.aiModel);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ drafts: Draft[]; note: string; model: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await estimateMeal(text, model);
      if (!r.items.length) setError("Claude didn't find any food in that. Try describing it differently.");
      else setResult({ drafts: r.items.map((item) => ({ item, amount: num(item.amount) })), note: r.note, model: r.model });
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg === 'Failed to fetch' ? "Can't reach the server. AI entries need a connection." : msg);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const scaledOf = (d: Draft) => {
      const a = parsePositive(d.amount) ?? 0;
      const k = d.item.amount > 0 ? a / d.item.amount : 0;
      return { calories: d.item.calories * k, protein: d.item.protein * k, carbs: d.item.carbs * k, fat: d.item.fat * k };
    };
    const valid = result.drafts.length > 0 && result.drafts.every((d) => parsePositive(d.amount) !== null);
    const total = result.drafts.reduce((t, d) => t + scaledOf(d).calories, 0);
    const addAll = () => {
      const writes: Write[] = [];
      const view = withPending(store, writes);
      for (const d of result.drafts) {
        const amount = parsePositive(d.amount)!;
        let foodId = d.item.foodId && store.get('foods', d.item.foodId) ? d.item.foodId : null;
        if (!foodId) {
          const w = saveFood(null, {
            name: d.item.name, brand: null, barcode: null, baseAmount: d.item.amount, unit: d.item.unit,
            calories: d.item.calories, protein: d.item.protein, carbs: d.item.carbs, fat: d.item.fat, fiber: d.item.fiber,
            source: 'ai',
          });
          writes.push(...w);
          foodId = w[0].id;
        }
        writes.push(...addToDiary(view, props.date, foodId, amount));
      }
      void store.commit(writes);
      props.onAdded();
    };
    return (
      <div className="pad form">
        <div className="ai-head">
          <b className="ai-prompt">{result.drafts.length} item{result.drafts.length === 1 ? '' : 's'} · {Math.round(total)} kcal</b>
          <span className="tag">{result.model.toUpperCase()}</span>
        </div>
        {result.note && <p className="muted small">{result.note}</p>}
        <div className="cards">
          {result.drafts.map((d, i) => {
            const m = scaledOf(d);
            return (
              <div key={i} className="card ai-item">
                <div className="food-top">
                  <span className="entry-name">{d.item.name}</span>
                  <span className="tag">{d.item.foodId ? 'YOUR FOOD' : 'NEW'}</span>
                </div>
                <div className="ai-row">
                  <FloatField className="amount" label="Amount" suffix={d.item.unit} inputMode="decimal" value={d.amount}
                    onChange={(e) => setResult({ ...result, drafts: result.drafts.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)) })} />
                  <button className="icon" aria-label={`Remove ${d.item.name}`}
                    onClick={() => setResult({ ...result, drafts: result.drafts.filter((_, j) => j !== i) })}>✕</button>
                </div>
                <span className="entry-sub">
                  {Math.round(m.calories)} kcal · P {Math.round(m.protein)}g · C {Math.round(m.carbs)}g · F {Math.round(m.fat)}g
                </span>
              </div>
            );
          })}
        </div>
        <div className="actions">
          <button className="outline" onClick={() => setResult(null)}>Back</button>
          <button disabled={!valid} onClick={addAll}>Add to diary</button>
        </div>
      </div>
    );
  }

  return (
    <div className="pad form">
      <b className="ai-prompt">Describe what you ate:</b>
      <textarea rows={3} placeholder="e.g. 2 scrambled eggs with butter" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="model-pick">
        <span className="muted">Model</span>
        <div className="chips">
          {MODELS.map((m) => (
            <button key={m.id} className={`chip ${model === m.id ? 'on' : ''}`} onClick={() => setModel(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <button className="wide" disabled={!text.trim() || busy} onClick={() => void run()}>
        {busy ? 'Estimating…' : 'Estimate'}
      </button>
      {busy && <p className="muted small">Asking {MODELS.find((m) => m.id === model)!.label}… usually a few seconds{model === 'opus' ? ', longer with Opus' : ''}.</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** A read view that includes writes not committed yet (new foods made in the same step). */
function withPending(s: Snapshot, writes: Write[]): Snapshot {
  return {
    get: (table, id) => {
      const w = [...writes].reverse().find((x) => x.table === table && x.id === id);
      return w ? (w.data ?? undefined) as never : s.get(table, id);
    },
    list: (table) => s.list(table),
  };
}
