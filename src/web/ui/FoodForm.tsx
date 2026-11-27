// Create or edit a food by hand (also used to confirm a scanned one).

import { useState } from 'react';
import { saveFood } from '../../core/ops.ts';
import type { Food } from '../../core/types.ts';
import { store } from '../store.ts';
import { num, parseNonNegative, parsePositive } from '../util.ts';
import { Field, Sheet } from './Sheet.tsx';

const BLANK: Food = {
  name: '', brand: null, barcode: null, baseAmount: 100, unit: 'g',
  calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, source: 'manual',
};

export function FoodForm(props: {
  /** Editing this food; a new one when absent. */
  foodId?: string;
  initial?: Partial<Food>;
  title?: string;
  note?: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const start = { ...BLANK, ...props.initial };
  const [f, setF] = useState(() => ({
    name: start.name, brand: start.brand ?? '', barcode: start.barcode ?? '',
    baseAmount: num(start.baseAmount), unit: start.unit,
    calories: num(start.calories, 1), protein: num(start.protein, 1), carbs: num(start.carbs, 1),
    fat: num(start.fat, 1), fiber: num(start.fiber, 1),
  }));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const base = parsePositive(f.baseAmount);
  const macros = { calories: parseNonNegative(f.calories), protein: parseNonNegative(f.protein), carbs: parseNonNegative(f.carbs), fat: parseNonNegative(f.fat), fiber: parseNonNegative(f.fiber) };
  const valid = f.name.trim() !== '' && f.unit.trim() !== '' && base !== null && Object.values(macros).every((v) => v !== null);

  const save = () => {
    if (!valid) return;
    const food: Food = {
      name: f.name.trim(), brand: f.brand.trim() || null, barcode: f.barcode.trim() || null,
      baseAmount: base!, unit: f.unit.trim(),
      calories: macros.calories!, protein: macros.protein!, carbs: macros.carbs!, fat: macros.fat!, fiber: macros.fiber!,
      source: start.source,
    };
    const writes = saveFood(props.foodId ?? null, food);
    void store.commit(writes);
    props.onSaved(writes[0].id);
  };

  return (
    <Sheet title={props.title ?? (props.foodId ? 'Edit food' : 'New food')} onClose={props.onClose}>
      {props.note && <p className="note">{props.note}</p>}
      <Field label="Name"><input autoFocus={!props.foodId} value={f.name} onChange={set('name')} /></Field>
      <div className="grid2">
        <Field label="Brand"><input value={f.brand} onChange={set('brand')} placeholder="optional" /></Field>
        <Field label="Barcode"><input inputMode="numeric" value={f.barcode} onChange={set('barcode')} placeholder="optional" /></Field>
      </div>
      <div className="grid2">
        <Field label="Macros are for"><input inputMode="decimal" value={f.baseAmount} onChange={set('baseAmount')} /></Field>
        <Field label="Unit" hint="g, oz, serving, taco…"><input value={f.unit} onChange={set('unit')} /></Field>
      </div>
      <div className="grid3">
        <Field label="Calories"><input inputMode="decimal" value={f.calories} onChange={set('calories')} /></Field>
        <Field label="Protein (g)"><input inputMode="decimal" value={f.protein} onChange={set('protein')} /></Field>
        <Field label="Carbs (g)"><input inputMode="decimal" value={f.carbs} onChange={set('carbs')} /></Field>
        <Field label="Fat (g)"><input inputMode="decimal" value={f.fat} onChange={set('fat')} /></Field>
        <Field label="Fiber (g)"><input inputMode="decimal" value={f.fiber} onChange={set('fiber')} /></Field>
      </div>
      <div className="row end">
        <button className="ghost" onClick={props.onClose}>Cancel</button>
        <button disabled={!valid} onClick={save}>Save</button>
      </div>
    </Sheet>
  );
}
