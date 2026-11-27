// The food database: search, edit, delete, add foods and recipes.

import { useState } from 'react';
import { deleteFood, localToday } from '../../core/ops.ts';
import type { Food } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { useStore } from '../util.ts';
import { FoodForm } from './FoodForm.tsx';
import { FoodList, SearchBar, useFoodSearch, type Sort } from './FoodPicker.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { RecipeEditor } from './RecipeEditor.tsx';
import { Confirm, Menu } from './Sheet.tsx';

type Open =
  | { kind: 'menu'; food: WithId<Food> }
  | { kind: 'edit'; food: WithId<Food> }
  | { kind: 'delete'; food: WithId<Food> }
  | { kind: 'add'; food: WithId<Food> }
  | { kind: 'newFood' }
  | { kind: 'newRecipe' };

export function Foods() {
  const s = useStore();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('az');
  const [open, setOpen] = useState<Open | null>(null);
  const foods = useFoodSearch(query, sort);
  const close = () => setOpen(null);

  return (
    <div className="screen">
      <div className="row wrap">
        <button onClick={() => setOpen({ kind: 'newFood' })}>＋ Food</button>
        <button onClick={() => setOpen({ kind: 'newRecipe' })}>＋ Recipe</button>
        <span className="muted push">{foods.length} foods</span>
      </div>
      <SearchBar query={query} setQuery={setQuery} sort={sort} setSort={setSort} />
      <FoodList foods={foods} onPick={(food) => setOpen({ kind: 'menu', food })} />

      {open?.kind === 'menu' && (
        <Menu title={open.food.name} onClose={close} items={[
          { label: "Add to today's diary", onClick: () => setOpen({ kind: 'add', food: open.food }) },
          { label: open.food.source === 'recipe' ? 'Edit recipe' : 'Edit food', onClick: () => setOpen({ kind: 'edit', food: open.food }) },
          { label: 'Delete', danger: true, onClick: () => setOpen({ kind: 'delete', food: open.food }) },
          { label: 'Cancel', onClick: close },
        ]} />
      )}
      {open?.kind === 'add' && <ItemSheet foodId={open.food.id} date={localToday()} onClose={close} />}
      {open?.kind === 'edit' && (open.food.source === 'recipe'
        ? <RecipeEditor recipeId={open.food.id} onClose={close} />
        : <FoodForm foodId={open.food.id} initial={open.food} onClose={close} onSaved={close} />)}
      {open?.kind === 'newFood' && <FoodForm onClose={close} onSaved={close} />}
      {open?.kind === 'newRecipe' && <RecipeEditor onClose={close} />}
      {open?.kind === 'delete' && (() => {
        const used = s.list('diary').filter((e) => e.foodId === open.food.id).length;
        const daily = s.list('recurring').filter((r) => r.foodId === open.food.id).length;
        const inRecipes = s.list('recipeIngredients').filter((i) => i.foodId === open.food.id).length;
        const parts = [
          used && `${used} diary entr${used === 1 ? 'y' : 'ies'}`,
          daily && `${daily} recurring entr${daily === 1 ? 'y' : 'ies'}`,
          inRecipes && `its place in ${inRecipes} recipe${inRecipes === 1 ? '' : 's'}`,
        ].filter(Boolean);
        return (
          <Confirm
            title={`Delete ${open.food.name}?`}
            message={parts.length ? `This also deletes ${parts.join(', ')}. That changes past days' totals.` : 'It isn\'t used anywhere.'}
            action="Delete"
            onConfirm={() => void store.commit(deleteFood(store, open.food.id))}
            onClose={close}
          />
        );
      })()}
    </div>
  );
}
