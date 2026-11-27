// Create or edit a recipe: a name, how much it makes, and its ingredients.

import { useMemo, useState } from 'react';
import { ingredientsOf, recipeMacros, saveRecipe, type IngredientDraft } from '../../core/ops.ts';
import { scaled } from '../../core/macros.ts';
import { store } from '../store.ts';
import { grams, kcal, num, parsePositive, useStore } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch, type Sort } from './FoodPicker.tsx';
import { Field, Sheet } from './Sheet.tsx';

interface Draft {
  key: number;
  foodId: string;
  amount: string;
}

let nextKey = 1;

export function RecipeEditor(props: { recipeId?: string; onClose: () => void; onSaved?: (id: string) => void }) {
  const s = useStore();
  const existing = props.recipeId ? s.get('foods', props.recipeId) : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [makes, setMakes] = useState(num(existing?.baseAmount ?? 1));
  const [unit, setUnit] = useState(existing?.unit ?? 'serving');
  const [items, setItems] = useState<Draft[]>(() =>
    props.recipeId ? ingredientsOf(s, props.recipeId).map((i) => ({ key: nextKey++, foodId: i.foodId, amount: num(i.amount) })) : [],
  );
  const [picking, setPicking] = useState(false);

  const drafts: IngredientDraft[] = items
    .map((i) => ({ foodId: i.foodId, amount: parsePositive(i.amount) ?? 0 }))
    .filter((d) => d.amount > 0);
  const totals = useMemo(() => recipeMacros(s, drafts), [s.getVersion(), JSON.stringify(drafts)]);
  const base = parsePositive(makes);
  const valid = name.trim() !== '' && unit.trim() !== '' && base !== null && drafts.length > 0 && drafts.length === items.length;

  if (picking) {
    return <IngredientPicker onClose={() => setPicking(false)} onPick={(foodId) => {
      const f = s.get('foods', foodId);
      setItems([...items, { key: nextKey++, foodId, amount: num(f?.baseAmount ?? 1) }]);
      setPicking(false);
    }} />;
  }

  const save = () => {
    if (!valid) return;
    const writes = saveRecipe(store, props.recipeId ?? null, { name: name.trim(), baseAmount: base!, unit: unit.trim() }, drafts);
    void store.commit(writes);
    props.onSaved?.(writes[0].id);
    props.onClose();
  };

  return (
    <Sheet title={props.recipeId ? 'Edit recipe' : 'New recipe'} onClose={props.onClose} wide>
      <Field label="Name"><input autoFocus={!props.recipeId} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="grid2">
        <Field label="Makes"><input inputMode="decimal" value={makes} onChange={(e) => setMakes(e.target.value)} /></Field>
        <Field label="Unit"><input value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
      </div>
      <h3 className="section">Ingredients</h3>
      <div className="list">
        {items.length === 0 && <p className="empty">No ingredients yet.</p>}
        {items.map((i) => {
          const f = s.get('foods', i.foodId);
          const m = f ? scaled(f, parsePositive(i.amount) ?? 0) : null;
          return (
            <div key={i.key} className="item ingredient">
              <div className="item-main">
                <span className="item-name">{f?.name ?? '(deleted food)'}</span>
                <span className="item-sub">{m ? `${kcal(m.calories)} kcal` : ''}</span>
              </div>
              <input className="amount" inputMode="decimal" value={i.amount}
                onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, amount: e.target.value } : x)))} />
              <span className="unit">{f?.unit}</span>
              <button className="icon" aria-label="Remove ingredient" onClick={() => setItems(items.filter((x) => x.key !== i.key))}>✕</button>
            </div>
          );
        })}
      </div>
      <button className="ghost" onClick={() => setPicking(true)}>＋ Add ingredient</button>
      <div className="preview">
        <span>Per {num(base ?? 0)} {unit}:</span>
        <span><b>{kcal(totals.calories)}</b> kcal</span>
        <span>P {grams(totals.protein)}</span>
        <span>C {grams(totals.carbs)}</span>
        <span>F {grams(totals.fat)}</span>
        <span>Fiber {grams(totals.fiber)}</span>
      </div>
      <p className="muted small">Adding a recipe to the diary adds each ingredient, scaled to the amount you eat.</p>
      <div className="row end">
        <button className="ghost" onClick={props.onClose}>Cancel</button>
        <button disabled={!valid} onClick={save}>Save recipe</button>
      </div>
    </Sheet>
  );
}

function IngredientPicker(props: { onClose: () => void; onPick: (foodId: string) => void }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [creating, setCreating] = useState(false);
  const foods = useFoodSearch(query, sort, { includeRecipes: false });
  if (creating) return <FoodForm onClose={() => setCreating(false)} onSaved={props.onPick} />;
  return (
    <Sheet title="Add ingredient" onClose={props.onClose} wide>
      <button className="ghost" onClick={() => setCreating(true)}>＋ New food</button>
      <SearchBar query={query} setQuery={setQuery} sort={sort} setSort={setSort} autoFocus />
      <FoodList foods={foods} onPick={(f) => props.onPick(f.id)} />
    </Sheet>
  );
}
