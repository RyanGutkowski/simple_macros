// How much of a food: add it to a day (once or every day), or change/remove a diary entry.

import { useState } from 'react';
import { scaled } from '../../core/macros.ts';
import { addRecurring, addToDiary, ingredientsOf, removeDiary, setDiaryAmount } from '../../core/ops.ts';
import type { DiaryEntry } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { grams, kcal, longDate, num, parsePositive, useStore } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { RecipeEditor } from './RecipeEditor.tsx';
import { Field, Sheet } from './Sheet.tsx';

export function ItemSheet(props: {
  foodId: string;
  date: string;
  /** Set when changing an existing diary entry. */
  entry?: WithId<DiaryEntry>;
  onClose: () => void;
  /** After adding (the add flow closes itself too). */
  onAdded?: () => void;
}) {
  const s = useStore();
  const food = s.get('foods', props.foodId);
  const [amount, setAmount] = useState(() => num(props.entry?.amount ?? food?.baseAmount ?? 1));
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
    <Sheet title={food.name} onClose={props.onClose}>
      <p className="muted">
        {food.brand ? `${food.brand} · ` : ''}{kcal(food.calories)} kcal per {num(food.baseAmount)} {food.unit}
        {isRecipe ? ` · recipe, adds its ${parts} ingredient${parts === 1 ? '' : 's'}` : ''}
      </p>
      <Field label={`Amount (${food.unit})`}>
        <input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (props.entry ? save() : add())} />
      </Field>
      <div className="preview">
        <span><b>{kcal(m.calories)}</b> kcal</span>
        <span>P {grams(m.protein)}</span>
        <span>C {grams(m.carbs)}</span>
        <span>F {grams(m.fat)}</span>
        <span>Fiber {grams(m.fiber)}</span>
      </div>
      {note && <p className="note">{note}</p>}
      <div className="row wrap">
        {props.entry ? (
          <>
            <button disabled={value === null} onClick={save}>Save</button>
            <button className="danger" onClick={() => { void store.commit(removeDiary(props.entry!.id)); props.onClose(); }}>Remove</button>
          </>
        ) : (
          <>
            <button disabled={value === null} onClick={add}>Add</button>
            {!isRecipe && <button className="ghost" disabled={value === null} onClick={addEveryDay}>Add every day</button>}
          </>
        )}
        <button className="ghost" onClick={() => setEditFood(true)}>{isRecipe ? 'Edit recipe' : 'Edit food'}</button>
      </div>
    </Sheet>
  );
}
