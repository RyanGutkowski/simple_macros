// Search the food database: recently used first, or A–Z. Used to add to the diary, to pick a
// recipe ingredient, and as the Foods tab.

import { useMemo, useState } from 'react';
import { lastUsed } from '../../core/ops.ts';
import type { Food } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { kcal, num, useStore } from '../util.ts';

export type Sort = 'recent' | 'az';

export function useFoodSearch(query: string, sort: Sort, opts: { includeRecipes?: boolean } = {}): WithId<Food>[] {
  const s = useStore();
  const v = s.getVersion();
  const used = useMemo(() => lastUsed(s.list('diary')), [v]);
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const list = s.list('foods').filter((f) => {
      if (f.source === 'import') return false; // hidden, as in the old app
      if (f.source === 'recipe' && opts.includeRecipes === false) return false;
      const hay = `${f.name} ${f.brand ?? ''} ${f.barcode ?? ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const byName = (a: WithId<Food>, b: WithId<Food>) => a.name.localeCompare(b.name);
    if (sort === 'az') return list.sort(byName);
    return list.sort((a, b) => (used.get(b.id) ?? '').localeCompare(used.get(a.id) ?? '') || byName(a, b));
  }, [v, query, sort, opts.includeRecipes]);
}

export function FoodList(props: { foods: WithId<Food>[]; onPick: (f: WithId<Food>) => void; limit?: number }) {
  const [shown, setShown] = useState(props.limit ?? 60);
  const list = props.foods.slice(0, shown);
  return (
    <div className="list">
      {props.foods.length === 0 && <p className="empty">No foods match.</p>}
      {list.map((f) => (
        <button key={f.id} className="item" onClick={() => props.onPick(f)}>
          <div className="item-main">
            <span className="item-name">{f.source === 'recipe' ? '🍲 ' : ''}{f.name}</span>
            <span className="item-sub">{f.brand ? `${f.brand} · ` : ''}per {num(f.baseAmount)} {f.unit}</span>
          </div>
          <span className="macro-line"><b>{kcal(f.calories)}</b> kcal</span>
        </button>
      ))}
      {props.foods.length > shown && (
        <button className="link center" onClick={() => setShown(shown + 100)}>Show more ({props.foods.length - shown} left)</button>
      )}
    </div>
  );
}

export function SearchBar(props: { query: string; setQuery: (q: string) => void; sort: Sort; setSort: (s: Sort) => void; autoFocus?: boolean }) {
  return (
    <div className="search">
      <input type="search" placeholder="Search foods" autoFocus={props.autoFocus} value={props.query} onChange={(e) => props.setQuery(e.target.value)} />
      <div className="seg">
        <button className={props.sort === 'recent' ? 'on' : ''} onClick={() => props.setSort('recent')}>Recent</button>
        <button className={props.sort === 'az' ? 'on' : ''} onClick={() => props.setSort('az')}>A–Z</button>
      </div>
    </div>
  );
}
