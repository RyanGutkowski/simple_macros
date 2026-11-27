// Adding food to a day: pick from the database, make a new food, or scan a barcode.

import { useState } from 'react';
import type { Food } from '../../core/types.ts';
import { longDate } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch, type Sort } from './FoodPicker.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { Scanner } from './Scanner.tsx';
import { Sheet } from './Sheet.tsx';

type Step =
  | { kind: 'search' }
  | { kind: 'new'; initial?: Partial<Food>; note?: string }
  | { kind: 'scan' }
  | { kind: 'amount'; foodId: string };

export function AddFlow(props: { date: string; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'search' });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const foods = useFoodSearch(query, sort);

  if (step.kind === 'amount') {
    return <ItemSheet foodId={step.foodId} date={props.date} onClose={() => setStep({ kind: 'search' })} onAdded={props.onClose} />;
  }
  if (step.kind === 'new') {
    return (
      <FoodForm
        initial={step.initial}
        note={step.note}
        title={step.initial?.source === 'barcode' ? 'Scanned food' : 'New food'}
        onClose={() => setStep({ kind: 'search' })}
        onSaved={(id) => setStep({ kind: 'amount', foodId: id })}
      />
    );
  }
  if (step.kind === 'scan') {
    return (
      <Scanner
        onClose={() => setStep({ kind: 'search' })}
        onFood={(id) => setStep({ kind: 'amount', foodId: id })}
        onNew={(initial, note) => setStep({ kind: 'new', initial, note })}
      />
    );
  }

  return (
    <Sheet title={`Add to ${longDate(props.date)}`} onClose={props.onClose} wide>
      <div className="row wrap tabs-row">
        <button className="ghost" onClick={() => setStep({ kind: 'scan' })}>▦ Scan barcode</button>
        <button className="ghost" onClick={() => setStep({ kind: 'new' })}>＋ New food</button>
        <button className="ghost" disabled title="Comes with the Claude step">✦ AI (soon)</button>
      </div>
      <SearchBar query={query} setQuery={setQuery} sort={sort} setSort={setSort} autoFocus />
      <FoodList foods={foods} onPick={(f) => setStep({ kind: 'amount', foodId: f.id })} />
    </Sheet>
  );
}
