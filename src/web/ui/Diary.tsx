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
import { kcal, longDate, num, parsePositive, ratioColor, useSettings, useStore } from '../util.ts';
import { AddFlow } from './AddFlow.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { Confirm, Field, Menu, Sheet } from './Sheet.tsx';
import { Icon } from './icons.tsx';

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

  const fmtEntry = (amount: number, unit: string, m: Macros) =>
    `${num(amount)} ${unit} · P ${Math.round(m.protein)}g · C ${Math.round(m.carbs)}g · F ${Math.round(m.fat)}g` +
    (m.fiber > 0 ? ` · Fi ${Math.round(m.fiber)}g` : '');

  return (
    <div className="screen">
      <div className="date-nav">
        <button className="icon chevron" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
        <label className="date-pick">
          <span>{headerDate(date)}</span>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <button className="icon chevron" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      </div>
      {date !== today && <button className="link center" onClick={() => setDate(today)}>Back to today</button>}

      <Summary totals={totals} goals={settings.goals} />

      <h3 className="label">{date === today ? "Today's entries" : 'Entries'}</h3>
      <div className="cards">
        {entries.length === 0 && recurring.length === 0 && <p className="empty">Nothing logged yet. Tap + to add food.</p>}
        {entries.map((e) => {
          const f = foods.get(e.foodId);
          if (!f) return null;
          const m = scaled(f, e.amount);
          return (
            <button key={e.id} className="card entry" onClick={() => setEditing(e)}>
              <div className="entry-main">
                <span className="entry-name">{f.name}</span>
                <span className="entry-sub">{fmtEntry(e.amount, e.unit, m)}</span>
              </div>
              <span className="entry-kcal">{kcal(m.calories)} kcal <span className="chev">›</span></span>
            </button>
          );
        })}
      </div>

      {recurring.length + skipped.length > 0 && <h3 className="label">Recurring</h3>}
      <div className="cards">
        {recurring.map((r) => {
          const f = foods.get(r.entry.foodId);
          if (!f) return null;
          const m = scaled(f, r.amount);
          return (
            <button key={r.entry.id} className="card entry" onClick={() => setRecurringMenu(r)}>
              <div className="entry-main">
                <span className="entry-name"><Icon name="repeat" size={16} className="inline-icon" /> {f.name}</span>
                <span className="entry-sub">{fmtEntry(r.amount, r.entry.unit, m)}{r.override ? ' · changed today' : ''}</span>
              </div>
              <span className="entry-kcal">{kcal(m.calories)} kcal <span className="chev">›</span></span>
            </button>
          );
        })}
        {skipped.map((r) => {
          const f = foods.get(r.foodId);
          if (!f) return null;
          return (
            <button key={r.id} className="card entry skipped" onClick={() => setUndoSkip(r.id)}>
              <div className="entry-main">
                <span className="entry-name"><Icon name="repeat" size={16} className="inline-icon" /> {f.name}</span>
                <span className="entry-sub">skipped for this day · tap to bring back</span>
              </div>
            </button>
          );
        })}
      </div>

      <button className="fab" onClick={() => setAdding(true)} aria-label="Add food"><Icon name="plus" size={30} /></button>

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

const HEADER_DATE = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** "FRI, NOV 27, 2026", as in the old app. */
function headerDate(date: string): string {
  return HEADER_DATE.format(new Date(`${date}T00:00:00Z`)).toUpperCase();
}

type Goals = { calories: number; protein: number; carbs: number; fat: number; fiber: number };

function Summary(props: { totals: Macros; goals: Goals }) {
  const { totals: t, goals: g } = props;
  const ratio = g.calories > 0 ? t.calories / g.calories : 0;
  const left = Math.round(g.calories) - Math.round(t.calories);
  const color = ratioColor(ratio);
  const macros = ([
    ['Protein', t.protein, g.protein, true],
    ['Carbs', t.carbs, g.carbs, false],
    ['Fat', t.fat, g.fat, false],
    ['Fiber', t.fiber, g.fiber, false],
  ] as const).filter(([, , goal]) => goal > 0);
  return (
    <>
      <div className="card hero">
        <h3 className="label">{left >= 0 ? 'Calories remaining' : 'Calories over'}</h3>
        <div className="hero-num">{Math.abs(left)}</div>
        <div className="hero-sub">
          <span style={{ color }}>{Math.round(t.calories)} eaten</span>
          <span className="muted">/ {Math.round(g.calories)} kcal goal</span>
        </div>
        <Bar ratio={ratio} color={color} />
      </div>
      {macros.length > 0 && (
        <div className="card macros">
          {macros.map(([label, value, goal, protein]) => (
            <div key={label} className="macro">
              <div className="macro-head">
                <span className="label">{label}</span>
                <span>{Math.round(value)}g / {Math.round(goal)}g</span>
              </div>
              <Bar ratio={value / goal} color={ratioColor(value / goal, protein)} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Bar(props: { ratio: number; color: string }) {
  return (
    <div className="bar">
      <div className="bar-fill" style={{ width: `${Math.min(100, Math.max(0, props.ratio * 100))}%`, background: props.color }} />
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

