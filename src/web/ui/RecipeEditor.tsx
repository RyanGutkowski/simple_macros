// Create or edit a recipe: a name, how much it makes, and its ingredients.

import { useMemo, useState } from 'react';
import { ingredientsOf, recipeMacros, saveRecipe, type IngredientDraft } from '../../core/ops.ts';
import { scaled } from '../../core/macros.ts';
import { store } from '../store.ts';
import { kcal, num, parsePositive, useStore } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch } from './FoodPicker.tsx';
import { FloatField, Sheet, UnitField } from './Sheet.tsx';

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
  const [makes, setMakes] = useState(existing ? num(existing.baseAmount) : '');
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
    <Sheet title={props.recipeId ? 'Edit Recipe' : 'Create Recipe'} onClose={props.onClose}>
      <div className="form">
        <FloatField label="Recipe name" autoFocus={!props.recipeId} value={name} onChange={(e) => setName(e.target.value)} />
        <div className="grid2">
          <FloatField label="Serving size" inputMode="decimal" value={makes} onChange={(e) => setMakes(e.target.value)} />
          <UnitField value={unit} onChange={setUnit} />
        </div>
      </div>
      <h3 className="sub-title">Ingredients</h3>
      <div className="ingredients">
        {items.map((i) => {
          const f = s.get('foods', i.foodId);
          const m = f ? scaled(f, parsePositive(i.amount) ?? 0) : null;
          return (
            <div key={i.key} className="ingredient">
              <div className="entry-main">
                <span className="ingredient-name">{f?.name ?? '(deleted food)'}</span>
                <span className="entry-sub">{m ? `${kcal(m.calories)} kcal` : ''}</span>
              </div>
              <FloatField className="amount" label={f?.unit ?? ''} inputMode="decimal" value={i.amount}
                onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, amount: e.target.value } : x)))} />
              <button className="icon" aria-label="Remove ingredient" onClick={() => setItems(items.filter((x) => x.key !== i.key))}>✕</button>
            </div>
          );
        })}
      </div>
      <button className="text-button" onClick={() => setPicking(true)}>+ Add ingredient</button>
      <p className="recipe-macros">
        Cal {Math.round(totals.calories)} · P {Math.round(totals.protein)}g · C {Math.round(totals.carbs)}g · F {Math.round(totals.fat)}g
      </p>
      <div className="actions">
        <button className="outline" onClick={props.onClose}>Cancel</button>
        <button disabled={!valid} onClick={save}>Save recipe</button>
      </div>
    </Sheet>
  );
}

function IngredientPicker(props: { onClose: () => void; onPick: (foodId: string) => void }) {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const foods = useFoodSearch(query, 'recent', { includeRecipes: false });
  if (creating) return <FoodForm onClose={() => setCreating(false)} onSaved={props.onPick} />;
  return (
    <Sheet title="Add Ingredient" onClose={props.onClose} tall>
      <SearchBar query={query} setQuery={setQuery} autoFocus />
      <button className="text-button" onClick={() => setCreating(true)}>+ Create new ingredient</button>
      <FoodList foods={foods} onPick={(f) => props.onPick(f.id)} />
    </Sheet>
  );
}
