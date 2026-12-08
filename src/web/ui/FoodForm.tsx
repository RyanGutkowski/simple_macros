// Create or edit a food by hand: the old app's Manual tab (name, brand, base amount, unit, macros).

import { useState } from 'react';
import { foodHasHistory, localToday, saveFood } from '../../core/ops.ts';
import type { Food } from '../../core/types.ts';
import { store } from '../store.ts';
import { num, parseNonNegative, parsePositive } from '../util.ts';
import { FloatField, Sheet, UnitField } from './Sheet.tsx';

const BLANK: Food = {
  name: '', brand: null, barcode: null, baseAmount: 100, unit: 'g',
  calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, source: 'manual',
};

/** The fields and Save button, for use inside a tab or a sheet. */
export function FoodFields(props: {
  foodId?: string;
  initial?: Partial<Food>;
  note?: string;
  onSaved?: (id: string) => void;
  /** Hands back the food instead of saving it (the AI review saves everything at the end). */
  onSubmit?: (food: Food) => void;
}) {
  const editing = !!props.foodId;
  const start = { ...BLANK, ...props.initial };
  // Values show when editing or prefilled with macros; a new or scanned-but-unknown food starts empty.
  const hasValues = editing || props.initial?.calories !== undefined;
  const show = (v: number) => (hasValues ? num(v, 1) : '');
  const [f, setF] = useState(() => ({
    name: start.name, brand: start.brand ?? '',
    baseAmount: hasValues ? num(start.baseAmount) : '', unit: start.unit,
    calories: show(start.calories), protein: show(start.protein), carbs: show(start.carbs), fat: show(start.fat), fiber: show(start.fiber),
  }));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const base = parsePositive(f.baseAmount);
  const required = (t: string) => (t.trim() === '' ? null : parseNonNegative(t));
  const macros = {
    calories: required(f.calories), protein: required(f.protein),
    carbs: parseNonNegative(f.carbs), fat: parseNonNegative(f.fat), fiber: parseNonNegative(f.fiber),
  };
  const valid = f.name.trim() !== '' && f.unit.trim() !== '' && base !== null && Object.values(macros).every((v) => v !== null);

  const save = () => {
    if (!valid) return;
    const food: Food = {
      name: f.name.trim(), brand: f.brand.trim() || null, barcode: start.barcode,
      baseAmount: base!, unit: f.unit.trim(),
      calories: macros.calories!, protein: macros.protein!, carbs: macros.carbs!, fat: macros.fat!, fiber: macros.fiber!,
      source: start.source,
    };
    if (props.onSubmit) return props.onSubmit(food);
    const writes = saveFood(store, props.foodId ?? null, food);
    void store.commit(writes);
    props.onSaved?.(writes[0].id);
  };

  // Editing a food that's in the diary: say what a change does to the days already logged.
  const saved = props.foodId ? store.get('foods', props.foodId) : undefined;
  const history = saved?.replacedBy
    ? 'An older version of this food, kept for the days logged with it. Changes here change those days.'
    : saved && foodHasHistory(store, props.foodId!, localToday())
      ? 'Changing the numbers saves a new version from today on. Days already logged keep the old numbers.'
      : null;

  return (
    <div className="form">
      {props.note && <p className="note">{props.note}</p>}
      {history && <p className="muted small">{history}</p>}
      <FloatField label="Name *" value={f.name} onChange={set('name')} />
      <FloatField label="Brand (optional)" value={f.brand} onChange={set('brand')} />
      <div className="grid2">
        <FloatField label="Base Amount *" inputMode="decimal" value={f.baseAmount} onChange={set('baseAmount')} />
        <UnitField label="Unit *" value={f.unit} onChange={(v) => setF({ ...f, unit: v })} />
      </div>
      <div className="grid2">
        <FloatField label="Calories *" inputMode="decimal" value={f.calories} onChange={set('calories')} />
        <FloatField label="Protein (g) *" inputMode="decimal" value={f.protein} onChange={set('protein')} />
        <FloatField label="Carbs (g)" inputMode="decimal" value={f.carbs} onChange={set('carbs')} />
        <FloatField label="Fat (g)" inputMode="decimal" value={f.fat} onChange={set('fat')} />
        <FloatField label="Fiber (g)" inputMode="decimal" value={f.fiber} onChange={set('fiber')} />
      </div>
      {start.barcode && <p className="muted small">Barcode {start.barcode}</p>}
      <button className="wide" disabled={!valid} onClick={save}>{props.onSubmit ? 'Done' : 'Save'}</button>
    </div>
  );
}

/** Editing (or adding) a food on its own, outside the add sheet. */
export function FoodForm(props: {
  foodId?: string;
  initial?: Partial<Food>;
  title?: string;
  note?: string;
  onClose: () => void;
  onSaved?: (id: string) => void;
  onSubmit?: (food: Food) => void;
}) {
  return (
    <Sheet title={props.title ?? (props.foodId ? 'Edit Food' : 'New Food')} onClose={props.onClose} tall>
      <FoodFields foodId={props.foodId} initial={props.initial} note={props.note} onSaved={props.onSaved} onSubmit={props.onSubmit} />
    </Sheet>
  );
}
