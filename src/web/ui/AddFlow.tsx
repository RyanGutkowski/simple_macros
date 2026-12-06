// Adding food, as in the old app: the diary's + opens the food list ("Add Food to Diary"); picking a
// food asks how much. The list's + opens the add sheet with BARCODE / MANUAL / AI tabs; a food made
// there goes straight to "how much".

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AiModel, Food } from '../../core/types.ts';
import { estimateMeal, shrinkPhoto, type EstimateItem, type ItemMacros, type MealPhoto } from '../api.ts';
import { store } from '../store.ts';
import { longDate, num, useSettings } from '../util.ts';
import { FoodFields } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch } from './FoodPicker.tsx';
import { Icon } from './icons.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { ScannerPanel } from './Scanner.tsx';
import { Sheet } from './Sheet.tsx';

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
  /** The AI tab is done adding its items to the diary. */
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

const MACROS = ['calories', 'protein', 'carbs', 'fat', 'fiber'] as const;

/** The saved food with Claude's estimate in place of its numbers (per its own base amount). */
function withClaudeNumbers(food: Food, item: EstimateItem): Food {
  const k = item.amount > 0 ? food.baseAmount / item.amount : 0;
  const out = { ...food };
  for (const m of MACROS) out[m] = Math.round(item[m] * k * 10) / 10;
  return out;
}

/** A matched food: what's saved next to what Claude estimates, for the same amount. */
function Compare(props: { item: EstimateItem; saved: ItemMacros; using: boolean; onUse: (v: boolean) => void }) {
  const { item, saved } = props;
  const line = (m: ItemMacros) => `${Math.round(m.calories)} kcal · P ${num(m.protein, 1)} · C ${num(m.carbs, 1)} · F ${num(m.fat, 1)}`;
  const same = MACROS.every((m) => Math.abs(item[m] - saved[m]) < 0.5);
  return (
    <div className="compare">
      <p className="muted small">For {num(item.amount)} {item.unit}:</p>
      <p className={props.using ? 'muted' : ''}><b>Saved</b> {line(saved)}</p>
      <p className={props.using ? '' : 'muted'}><b>Claude</b> {line(item)}</p>
      {!same && (
        <button className="outline wide" onClick={() => props.onUse(!props.using)}>
          {props.using ? 'Keep my saved numbers' : "Use Claude's numbers"}
        </button>
      )}
    </div>
  );
}

/**
 * Describe a meal for Claude, or show it: take a photo or pick one, with optional words for what the
 * photo can't show (the photo is shrunk on the phone before it goes up). The model starts at the one in Settings and can be changed for this
 * one estimate (a bigger model for a tricky meal) without changing the setting. Then, as in the old
 * app, each item Claude found opens in the food form to review and edit before saving (new ones as
 * foods with source AI; one Claude matched to a saved food edits that food, showing the saved numbers
 * beside Claude's own estimate with a button to take Claude's), and Save asks how much
 * to add, starting at Claude's amount. With several items they come one after another.
 */
function AiPanel(props: { date: string; onAdded: () => void }) {
  const settings = useSettings();
  const [model, setModel] = useState<AiModel>(settings.aiModel);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ photo: MealPhoto; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ items: EstimateItem[]; note: string; model: string } | null>(null);
  const [index, setIndex] = useState(0);
  const [useClaude, setUseClaude] = useState(false);
  const [howMuch, setHowMuch] = useState<string | null>(null);
  const added = useRef(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await estimateMeal(text, model, photo?.photo);
      if (!r.items.length) setError("Claude didn't find any food in that. Try describing it differently.");
      else { setResult(r); setIndex(0); setUseClaude(false); }
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg === 'Failed to fetch' ? "Can't reach the server. AI entries need a connection." : msg);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const item = result.items[index];
    const saved = item.foodId ? store.get('foods', item.foodId) : undefined;
    const many = result.items.length > 1;
    const next = () => {
      if (index + 1 < result.items.length) { setIndex(index + 1); setUseClaude(false); }
      else props.onAdded();
    };
    return (
      <div className="pad">
        <div className="ai-head">
          <b className="ai-prompt">Review and edit before saving{many ? ` (${index + 1} of ${result.items.length})` : ''}:</b>
          <span className="tag">{result.model.toUpperCase()}</span>
        </div>
        {index === 0 && result.note && <p className="muted small">{result.note}</p>}
        {saved && item.saved && <Compare item={item} saved={item.saved} using={useClaude} onUse={setUseClaude} />}
        <FoodFields
          key={`${index}-${useClaude}`}
          foodId={saved ? item.foodId! : undefined}
          note={saved ? 'Your saved food.' : undefined}
          initial={saved ? (useClaude ? withClaudeNumbers(saved, item) : saved) : {
            name: item.name, brand: null, barcode: null, baseAmount: item.amount, unit: item.unit,
            calories: item.calories, protein: item.protein, carbs: item.carbs, fat: item.fat, fiber: item.fiber,
            source: 'ai',
          }}
          onSaved={(id) => { added.current = false; setHowMuch(id); }}
        />
        {many && <button className="outline wide skip" onClick={next}>Skip this item</button>}
        {howMuch && createPortal(
          <ItemSheet
            foodId={howMuch}
            date={props.date}
            amount={item.amount}
            onAdded={() => { added.current = true; }}
            onClose={() => { setHowMuch(null); if (added.current) next(); }}
          />,
          document.body,
        )}
      </div>
    );
  }

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try { setPhoto(await shrinkPhoto(file)); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="pad form">
      <div className="ai-head">
        <b className="ai-prompt">{photo ? 'Anything to add?' : 'Describe what you ate:'}</b>
        {!photo && (
          <div className="photo-buttons">
            <PhotoButton icon="camera" label="Take a photo" capture onFile={(f) => void pick(f)} />
            <PhotoButton icon="image" label="Choose a photo" onFile={(f) => void pick(f)} />
          </div>
        )}
      </div>
      {photo && (
        <div className="ai-photo">
          <img src={photo.url} alt="Your meal" />
          <button className="icon" aria-label="Remove photo" onClick={() => setPhoto(null)}>✕</button>
        </div>
      )}
      <textarea
        rows={photo ? 2 : 3}
        placeholder={photo ? 'Optional, e.g. half portion, cooked in olive oil' : 'e.g. 2 scrambled eggs with butter'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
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
      <button className="wide" disabled={(!text.trim() && !photo) || busy} onClick={() => void run()}>
        {busy ? 'Estimating…' : 'Estimate'}
      </button>
      {busy && <p className="muted small">Asking {MODELS.find((m) => m.id === model)!.label}… usually a few seconds{model === 'opus' ? ', longer with Opus' : ''}.</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** A round icon button that opens the camera (`capture`) or the photo picker. */
function PhotoButton(props: { icon: 'camera' | 'image'; label: string; capture?: boolean; onFile: (f: File | undefined) => void }) {
  return (
    <label className="photo-button" aria-label={props.label} title={props.label}>
      <Icon name={props.icon} size={24} />
      <input
        type="file"
        accept="image/*"
        capture={props.capture ? 'environment' : undefined}
        hidden
        onChange={(e) => { props.onFile(e.target.files?.[0]); e.target.value = ''; }}
      />
    </label>
  );
}
