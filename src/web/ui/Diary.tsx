// The day's diary: totals against goals, the entries, and the recurring entries.

import { useMemo, useState } from 'react';
import { dayTotals, recurringCovers, resolveRecurring, scaled, type Macros, type ResolvedRecurring } from '../../core/macros.ts';
import {
  addDays, clearRecurringDay, editRecurringDay, editRecurringFuture, localToday,
  removeRecurringFuture, skipRecurringDay,
} from '../../core/ops.ts';
import type { DiaryEntry } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { dayLabel, grams, kcal, longDate, num, parsePositive, useSettings, useStore } from '../util.ts';
import { AddFlow } from './AddFlow.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { Confirm, Field, MacroLine, Menu, Sheet } from './Sheet.tsx';

export function Diary(props: { date: string; setDate: (d: string) => void }) {
  const s = useStore();
  const settings = useSettings();
  const { date, setDate } = props;
  const today = localToday();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<WithId<DiaryEntry> | null>(null);
  const [recurringMenu, setRecurringMenu] = useState<ResolvedRecurring | null>(null);

  const foods = useMemo(() => new Map(s.list('foods').map((f) => [f.id, f])), [s.getVersion()]);
  const entries = useMemo(
    () => s.list('diary').filter((e) => e.date === date).sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0)),
    [s.getVersion(), date],
  );
  const recurring = useMemo(() => resolveRecurring(date, s.list('recurring'), s.list('overrides')), [s.getVersion(), date]);
  // Skipped for this day: shown dimmed so the skip can be undone.
  const skipped = useMemo(() => {
    const skips = new Set(s.list('overrides').filter((o) => o.date === date && o.kind === 'skip').map((o) => o.recurringId));
    return s.list('recurring').filter((r) => skips.has(r.id) && recurringCovers(r, date));
  }, [s.getVersion(), date]);
  const [undoSkip, setUndoSkip] = useState<string | null>(null);
  const totals = useMemo(
    () => dayTotals(date, { foods, diary: entries, recurring: s.list('recurring'), overrides: s.list('overrides') }),
    [foods, entries, s.getVersion(), date],
  );

  return (
    <div className="screen">
      <div className="date-nav">
        <button className="icon" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
        <label className="date-pick">
          <span>{dayLabel(date, today)}</span>
          <small>{longDate(date)}</small>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <button className="icon" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      </div>
      {date !== today && <button className="link center" onClick={() => setDate(today)}>Back to today</button>}

      <Summary totals={totals} goals={settings.goals} />

      <div className="list">
        {entries.length === 0 && recurring.length === 0 && <p className="empty">Nothing logged yet. Tap + to add food.</p>}
        {entries.map((e) => {
          const f = foods.get(e.foodId);
          if (!f) return null;
          const m = scaled(f, e.amount);
          return (
            <button key={e.id} className="item" onClick={() => setEditing(e)}>
              <div className="item-main">
                <span className="item-name">{f.name}</span>
                <span className="item-sub">{num(e.amount)} {e.unit}{f.brand ? ` · ${f.brand}` : ''}</span>
              </div>
              <MacroLine {...m} />
            </button>
          );
        })}
        {recurring.length + skipped.length > 0 && <h3 className="section">Every day</h3>}
        {recurring.map((r) => {
          const f = foods.get(r.entry.foodId);
          if (!f) return null;
          const m = scaled(f, r.amount);
          return (
            <button key={r.entry.id} className="item recurring" onClick={() => setRecurringMenu(r)}>
              <div className="item-main">
                <span className="item-name">↻ {f.name}</span>
                <span className="item-sub">{num(r.amount)} {r.entry.unit}{r.override ? ' · changed for this day' : ''}</span>
              </div>
              <MacroLine {...m} />
            </button>
          );
        })}
        {skipped.map((r) => {
          const f = foods.get(r.foodId);
          if (!f) return null;
          return (
            <button key={r.id} className="item recurring skipped" onClick={() => setUndoSkip(r.id)}>
              <div className="item-main">
                <span className="item-name">↻ {f.name}</span>
                <span className="item-sub">skipped for this day</span>
              </div>
            </button>
          );
        })}
      </div>

      <button className="fab" onClick={() => setAdding(true)} aria-label="Add food">+</button>

      {adding && <AddFlow date={date} onClose={() => setAdding(false)} />}
      {editing && (
        <ItemSheet
          foodId={editing.foodId}
          date={date}
          entry={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {undoSkip && (
        <Menu title={foods.get(s.get('recurring', undoSkip)?.foodId ?? '')?.name ?? ''} onClose={() => setUndoSkip(null)} items={[
          { label: 'Bring it back for this day', onClick: () => { void store.commit(clearRecurringDay(undoSkip, date)); setUndoSkip(null); } },
          { label: 'Cancel', onClick: () => setUndoSkip(null) },
        ]} />
      )}
      {recurringMenu && (
        <RecurringActions r={recurringMenu} date={date} name={foods.get(recurringMenu.entry.foodId)?.name ?? ''} onClose={() => setRecurringMenu(null)} />
      )}
    </div>
  );
}

function Summary(props: { totals: Macros; goals: { calories: number; protein: number; carbs: number; fat: number; fiber: number } }) {
  const { totals: t, goals: g } = props;
  const left = g.calories - t.calories;
  return (
    <div className="card summary">
      <div className="summary-top">
        <div>
          <div className="big">{kcal(t.calories)}</div>
          <div className="muted">of {kcal(g.calories)} kcal</div>
        </div>
        <div className={`left ${left < 0 ? 'over' : ''}`}>
          <div className="big">{kcal(Math.abs(left))}</div>
          <div className="muted">{left < 0 ? 'over' : 'left'}</div>
        </div>
      </div>
      <Bar value={t.calories} goal={g.calories} />
      <div className="macros">
        <MacroBar label="Protein" value={t.protein} goal={g.protein} />
        <MacroBar label="Carbs" value={t.carbs} goal={g.carbs} />
        <MacroBar label="Fat" value={t.fat} goal={g.fat} />
        <MacroBar label="Fiber" value={t.fiber} goal={g.fiber} />
      </div>
    </div>
  );
}

function Bar(props: { value: number; goal: number }) {
  const pct = props.goal > 0 ? Math.min(100, (props.value / props.goal) * 100) : 0;
  return (
    <div className="bar">
      <div className={`bar-fill ${props.goal > 0 && props.value > props.goal ? 'over' : ''}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function MacroBar(props: { label: string; value: number; goal: number }) {
  return (
    <div className="macro">
      <div className="macro-head">
        <span>{props.label}</span>
        <span>{grams(props.value)}{props.goal > 0 ? ` / ${props.goal}g` : ''}</span>
      </div>
      {props.goal > 0 && <Bar value={props.value} goal={props.goal} />}
    </div>
  );
}

function RecurringActions(props: { r: ResolvedRecurring; date: string; name: string; onClose: () => void }) {
  const { r, date } = props;
  const [mode, setMode] = useState<'menu' | 'today' | 'future' | 'remove'>('menu');
  const [amount, setAmount] = useState(num(r.amount));
  const id = r.entry.id;

  if (mode === 'remove') {
    return (
      <Confirm
        title="Remove recurring entry?"
        message={`"${props.name}" will no longer be added automatically from ${longDate(date)} on. Earlier days keep it.`}
        action="Remove"
        onConfirm={() => void store.commit(removeRecurringFuture(store, id, date))}
        onClose={props.onClose}
      />
    );
  }
  if (mode === 'today' || mode === 'future') {
    const value = parsePositive(amount);
    return (
      <Sheet title={mode === 'today' ? 'Edit for this day only' : 'Edit all future'} onClose={props.onClose}>
        <Field label={`New amount (${r.entry.unit})`}>
          <input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <div className="row end">
          <button className="ghost" onClick={props.onClose}>Cancel</button>
          <button
            disabled={value === null}
            onClick={() => {
              if (value === null) return;
              void store.commit(mode === 'today' ? editRecurringDay(id, date, value) : editRecurringFuture(store, id, date, value));
              props.onClose();
            }}
          >Save</button>
        </div>
      </Sheet>
    );
  }
  return (
    <Menu
      title={props.name}
      onClose={props.onClose}
      items={[
        { label: 'Remove for this day only', onClick: () => { void store.commit(skipRecurringDay(id, date)); props.onClose(); } },
        { label: 'Undo the change for this day', hidden: !r.override, onClick: () => { void store.commit(clearRecurringDay(id, date)); props.onClose(); } },
        { label: 'Edit for this day only', onClick: () => setMode('today') },
        { label: 'Edit all future', onClick: () => setMode('future') },
        { label: 'Remove all future', danger: true, onClick: () => setMode('remove') },
        { label: 'Cancel', onClick: props.onClose },
      ]}
    />
  );
}

