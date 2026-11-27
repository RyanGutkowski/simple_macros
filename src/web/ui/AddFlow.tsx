// Adding food, as in the old app: the diary's + opens the food list ("Add Food to Diary"); picking a
// food asks how much. The list's + opens the add sheet with BARCODE / MANUAL / AI tabs; a food made
// there goes straight to "how much".

import { useState } from 'react';
import type { AiModel, Food } from '../../core/types.ts';
import { longDate, useSettings } from '../util.ts';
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
      {adding && <AddFoodSheet onClose={() => setAdding(false)} onFood={(id) => { setAdding(false); setAmountFor(id); }} />}
      {amountFor && <ItemSheet foodId={amountFor} date={props.date} onClose={() => setAmountFor(null)} onAdded={props.onClose} />}
    </div>
  );
}

type Tab = 'barcode' | 'manual' | 'ai';

/** The BARCODE / MANUAL / AI sheet. Opens on Manual, like the old app. */
export function AddFoodSheet(props: { onClose: () => void; onFood: (id: string) => void }) {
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
        {tab === 'ai' && <AiPanel />}
      </div>
    </Sheet>
  );
}

const MODELS: { id: AiModel; label: string }[] = [
  { id: 'haiku', label: 'Haiku' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
];

/** Describe a meal for Claude. The model starts at the one in Settings and can be changed for
 *  this one estimate (a bigger model for a tricky meal) without changing the setting. */
function AiPanel() {
  const settings = useSettings();
  const [model, setModel] = useState<AiModel>(settings.aiModel);
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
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
      <button className="wide" disabled={!text.trim()}
        onClick={() => setNote(`AI estimates (with ${MODELS.find((m) => m.id === model)!.label}) come with the Claude step, which is next on the list.`)}>
        Estimate
      </button>
      {note && <p className="muted small">{note}</p>}
    </div>
  );
}
