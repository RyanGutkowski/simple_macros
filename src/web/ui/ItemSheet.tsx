// How much of a food (the old app's item sheet): add it to a day once or every day, or change or
// remove a diary entry.

import { useState } from 'react';
import { scaled } from '../../core/macros.ts';
import { addRecurring, addToDiary, ingredientsOf, lastAmount, removeDiary, setDiaryAmount } from '../../core/ops.ts';
import type { DiaryEntry } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { longDate, num, parsePositive, useStore } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { Icon } from './icons.tsx';
import { RecipeEditor } from './RecipeEditor.tsx';
import { FloatField, Sheet } from './Sheet.tsx';

export function ItemSheet(props: {
  foodId: string;
  date: string;
  /** Set when changing an existing diary entry. */
  entry?: WithId<DiaryEntry>;
  /** Amount to start at when adding (default: the amount added last time, else the food's base amount). */
  amount?: number;
  onClose: () => void;
  /** After adding (the add flow closes itself too). */
  onAdded?: () => void;
}) {
  const s = useStore();
  const food = s.get('foods', props.foodId);
  const [amount, setAmount] = useState(() => num(props.entry?.amount ?? props.amount ?? lastAmount(s, props.foodId) ?? food?.baseAmount ?? 1));
  const [editFood, setEditFood] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!food) {
    return (
      <Sheet title="Food not found" onClose={props.onClose}>
        <p className="muted">This food was deleted.</p>
      </Sheet>
    );
  }
  if (editFood) {
    return food.source === 'recipe'
      ? <RecipeEditor recipeId={props.foodId} onClose={() => setEditFood(false)} />
      : <FoodForm foodId={props.foodId} initial={food} onClose={() => setEditFood(false)} onSaved={() => setEditFood(false)} />;
  }

  const value = parsePositive(amount);
  const m = scaled(food, value ?? 0);
  const isRecipe = food.source === 'recipe';
  const parts = isRecipe ? ingredientsOf(s, props.foodId).length : 0;

  const add = () => {
    if (value === null) return;
    void store.commit(addToDiary(store, props.date, props.foodId, value));
    props.onAdded?.();
    props.onClose();
  };
  const addEveryDay = () => {
    if (value === null) return;
    void store.commit(addRecurring(store, props.date, props.foodId, value));
    setNote(`${food.name} will be added every day from ${longDate(props.date)} on.`);
    setTimeout(() => { props.onAdded?.(); props.onClose(); }, 900);
  };
  const save = () => {
    if (value === null || !props.entry) return;
    void store.commit(setDiaryAmount(store, props.entry.id, value));
    props.onClose();
  };

  return (
    <Sheet onClose={props.onClose}>
      <div className="item-head">
        <h2 className="sheet-title">{food.name}</h2>
        <button className="icon" onClick={() => setEditFood(true)} aria-label={isRecipe ? 'Edit recipe' : 'Edit food'}><Icon name="edit" /></button>
      </div>
      <p className="muted">
        {food.brand ? `${food.brand} · ` : ''}per {num(food.baseAmount)} {food.unit}
        {isRecipe ? ` · adds its ${parts} ingredient${parts === 1 ? '' : 's'}` : ''}
      </p>
      <h3 className="label">Amount</h3>
      <FloatField label="Amount" suffix={food.unit} inputMode="decimal" autoFocus value={amount}
        onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (props.entry ? save() : add())} />
      <div className="card preview-card">
        <span>Calories: {Math.round(m.calories)}</span>
        <span>Protein: {num(m.protein, 1)} g</span>
        <span>Carbs: {num(m.carbs, 1)} g</span>
        <span>Fat: {num(m.fat, 1)} g</span>
        <span>Fiber: {num(m.fiber, 1)} g</span>
      </div>
      {note && <p className="note">{note}</p>}
      <div className="actions">
        {props.entry ? (
          <>
            <button className="outline danger-text" onClick={() => { void store.commit(removeDiary(props.entry!.id)); props.onClose(); }}>Remove</button>
            <button disabled={value === null} onClick={save}>Save</button>
          </>
        ) : (
          <>
            <button className="outline" onClick={props.onClose}>Cancel</button>
            {!isRecipe && <button className="outline" disabled={value === null} onClick={addEveryDay}>Add Recurring</button>}
            <button disabled={value === null} onClick={add}>Add</button>
          </>
        )}
      </div>
    </Sheet>
  );
}
