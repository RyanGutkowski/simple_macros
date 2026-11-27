// Weight log with a graph of weight (and its moving average) against daily calories.

import { useMemo, useRef, useState } from 'react';
import { dayTotals } from '../../core/macros.ts';
import { addDays, localToday, newId } from '../../core/ops.ts';
import type { DiaryEntry, Weight as WeightRow, WeightUnit } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { convertWeight, kcal, longDate, num, parsePositive, settingsWrite, useSettings, useStore } from '../util.ts';
import { Field, Sheet } from './Sheet.tsx';

const RANGES: [string, string, number | null][] = [
  ['W1', '1W', 7], ['M1', '1M', 30], ['M3', '3M', 91], ['Y1', '1Y', 365], ['Y3', '3Y', 1095], ['Y5', '5Y', 1826], ['ALL', 'All', null],
];

export function Weight() {
  const s = useStore();
  const settings = useSettings();
  const unit = settings.weightUnit;
  const g = settings.graph;
  const [editing, setEditing] = useState<WithId<WeightRow> | 'new' | null>(null);
  const v = s.getVersion();

  const weights = useMemo(
    () => s.list('weights').map((w) => ({ ...w, value: convertWeight(w.value, w.unit, unit) })).sort((a, b) => a.date.localeCompare(b.date)),
    [v, unit],
  );
  const today = localToday();
  const days = RANGES.find((r) => r[0] === g.timeRange)?.[2] ?? null;
  const from = days === null ? (weights[0]?.date ?? today) : addDays(today, -days);

  const calories = useMemo(() => {
    if (!g.showCalories) return new Map<string, number>();
    const foods = new Map(s.list('foods').map((f) => [f.id, f]));
    const byDay = new Map<string, DiaryEntry[]>();
    for (const e of s.list('diary')) if (e.date >= from) (byDay.get(e.date) ?? byDay.set(e.date, []).get(e.date)!).push(e);
    const recurring = s.list('recurring');
    const overrides = s.list('overrides');
    const out = new Map<string, number>();
    for (const [day, diary] of byDay) out.set(day, dayTotals(day, { foods, diary, recurring, overrides }).calories);
    return out;
  }, [v, from, g.showCalories]);

  const setGraph = (patch: Partial<typeof g>) => void store.commit(settingsWrite({ ...settings, graph: { ...g, ...patch } }));
  const shown = weights.filter((w) => w.date >= from);
  const latest = weights[weights.length - 1];

  return (
    <div className="screen">
      <div className="card">
        <div className="summary-top">
          <div>
            <div className="big">{latest ? `${num(latest.value, 1)} ${unit}` : '—'}</div>
            <div className="muted">{latest ? longDate(latest.date) : 'No weights yet'}</div>
          </div>
          {shown.length > 1 && (
            <div className="left">
              <div className="big">{signed(shown[shown.length - 1].value - shown[0].value)}</div>
              <div className="muted">over this range</div>
            </div>
          )}
        </div>
        <div className="seg ranges">
          {RANGES.map(([id, label]) => (
            <button key={id} className={g.timeRange === id ? 'on' : ''} onClick={() => setGraph({ timeRange: id })}>{label}</button>
          ))}
        </div>
        <Chart weights={shown} calories={calories} from={from} to={today} unit={unit}
          showWeight={g.showWeight} showCalories={g.showCalories} ma={g.showMovingAverage ? g.movingAverageDays : 0} all={weights} />
        <div className="row wrap toggles">
          <label><input type="checkbox" checked={g.showWeight} onChange={(e) => setGraph({ showWeight: e.target.checked })} /> Weight</label>
          <label><input type="checkbox" checked={g.showCalories} onChange={(e) => setGraph({ showCalories: e.target.checked })} /> Calories</label>
          <label><input type="checkbox" checked={g.showMovingAverage} onChange={(e) => setGraph({ showMovingAverage: e.target.checked })} /> Average of</label>
          <input className="tiny" inputMode="numeric" value={g.movingAverageDays}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 2 && n <= 90) setGraph({ movingAverageDays: n }); }} />
          <span className="muted">days</span>
        </div>
      </div>

      <div className="row">
        <h3 className="section">Entries</h3>
        <button className="push" onClick={() => setEditing('new')}>＋ Weight</button>
      </div>
      <div className="list">
        {weights.length === 0 && <p className="empty">No weights yet.</p>}
        {[...weights].reverse().slice(0, 200).map((w, i, arr) => {
          const prev = arr[i + 1];
          return (
            <button key={w.id} className="item" onClick={() => setEditing(s.list('weights').find((x) => x.id === w.id)!)}>
              <div className="item-main">
                <span className="item-name">{num(w.value, 1)} {unit}</span>
                <span className="item-sub">{longDate(w.date)}</span>
              </div>
              {prev && <span className="macro-line">{signed(w.value - prev.value)}</span>}
            </button>
          );
        })}
      </div>
      {editing && <WeightSheet entry={editing === 'new' ? null : editing} unit={unit} onClose={() => setEditing(null)} />}
    </div>
  );
}

function signed(d: number): string {
  return `${d > 0 ? '+' : d < 0 ? '−' : '±'}${num(Math.abs(d), 1)}`;
}

/** Trailing average over the `days` days ending at each entry. */
function movingAverage(all: { date: string; value: number }[], days: number): Map<string, number> {
  const out = new Map<string, number>();
  let start = 0;
  let sum = 0;
  for (let i = 0; i < all.length; i++) {
    sum += all[i].value;
    const cutoff = addDays(all[i].date, -(days - 1));
    while (all[start].date < cutoff) sum -= all[start++].value;
    out.set(all[i].date, sum / (i - start + 1));
  }
  return out;
}

function Chart(props: {
  weights: { date: string; value: number }[];
  all: { date: string; value: number }[];
  calories: Map<string, number>;
  from: string;
  to: string;
  unit: WeightUnit;
  showWeight: boolean;
  showCalories: boolean;
  ma: number;
}) {
  const W = 600, H = 240, L = 44, R = 44, T = 12, B = 24;
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const t0 = Date.parse(props.from), t1 = Math.max(Date.parse(props.to), t0 + 86_400_000);
  const x = (d: string) => L + ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - R);
  const ma = useMemo(() => (props.ma ? movingAverage(props.all, props.ma) : null), [props.all, props.ma]);
  const ws = props.weights;
  const vals = ws.map((w) => w.value).concat(ma ? ws.map((w) => ma.get(w.date)!) : []);
  const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
  const y = (v: number) => T + (1 - (v - lo) / Math.max(hi - lo, 1)) * (H - T - B);
  const calDays = [...props.calories.entries()].filter(([d]) => d >= props.from).sort((a, b) => a[0].localeCompare(b[0]));
  // Few days: bars from zero. Many days: a line over the range actually eaten, so it stays readable.
  const calBars = calDays.length <= 45;
  const cmax = Math.max(1, ...calDays.map(([, c]) => c));
  const cmin = calBars ? 0 : Math.min(cmax - 1, ...calDays.map(([, c]) => c)) * 0.95;
  const yc = (c: number) => H - B - ((c - cmin) / (cmax - cmin)) * (H - T - B);
  const barW = Math.max(1, ((W - L - R) / Math.max(1, (t1 - t0) / 86_400_000)) * 0.7);
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');

  const pick = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    const t = t0 + ((px - L) / (W - L - R)) * (t1 - t0);
    const candidates = [...ws.map((w) => w.date), ...calDays.map(([d]) => d)];
    let best: string | null = null;
    for (const d of candidates) if (best === null || Math.abs(Date.parse(d) - t) < Math.abs(Date.parse(best) - t)) best = d;
    setHover(best);
  };

  if (!ws.length && !calDays.length) return <p className="empty">Nothing in this range.</p>;
  const ticks = ws.length ? [lo, (lo + hi) / 2, hi] : [];
  const hw = hover ? ws.find((w) => w.date === hover) : undefined;
  const hc = hover ? props.calories.get(hover) : undefined;

  return (
    <div className="chart">
      <div className="readout">
        {hover ? (
          <>
            <b>{longDate(hover)}</b>
            {hw && <span className="w">{num(hw.value, 1)} {props.unit}</span>}
            {hw && ma && <span className="ma">avg {num(ma.get(hw.date)!, 1)}</span>}
            {hc !== undefined && <span className="c">{kcal(hc)} kcal</span>}
          </>
        ) : <span className="muted">Tap the graph for a day's numbers</span>}
      </div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} onPointerDown={(e) => pick(e.clientX)} onPointerMove={(e) => e.buttons && pick(e.clientX)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="axis">{num(v, 0)}</text>
          </g>
        ))}
        {props.showCalories && calBars && calDays.map(([d, c]) => (
          <rect key={d} x={x(d) - barW / 2} y={yc(c)} width={barW} height={H - B - yc(c)} className="cal" />
        ))}
        {props.showCalories && !calBars && <path d={path(calDays.map(([d, c]) => [x(d), yc(c)]))} className="cal-line" />}
        {props.showCalories && calDays.length > 0 && (
          <>
            <text x={W - R + 6} y={T + 10} className="axis cal-axis">{kcal(cmax)}</text>
            {!calBars && <text x={W - R + 6} y={H - B} className="axis cal-axis">{kcal(cmin)}</text>}
          </>
        )}
        {props.showWeight && ma && ws.length > 1 && <path d={path(ws.map((w) => [x(w.date), y(ma.get(w.date)!)]))} className="ma" />}
        {props.showWeight && ws.length > 1 && <path d={path(ws.map((w) => [x(w.date), y(w.value)]))} className="w" />}
        {props.showWeight && ws.length <= 40 && ws.map((w) => <circle key={w.date} cx={x(w.date)} cy={y(w.value)} r={2.5} className="dot" />)}
        {hover && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cursor" />}
        <text x={L} y={H - 6} className="axis">{longDate(props.from)}</text>
        <text x={W - R} y={H - 6} textAnchor="end" className="axis">{longDate(props.to)}</text>
      </svg>
    </div>
  );
}

function WeightSheet(props: { entry: WithId<WeightRow> | null; unit: WeightUnit; onClose: () => void }) {
  const e = props.entry;
  const [date, setDate] = useState(e?.date ?? localToday());
  const [value, setValue] = useState(e ? num(convertWeight(e.value, e.unit, props.unit), 1) : '');
  const v = parsePositive(value);
  const sameDay = store.list('weights').find((w) => w.date === date && w.id !== e?.id);

  const save = () => {
    if (v === null) return;
    // One weight per day: saving onto a day that has one replaces it.
    const id = e?.id ?? sameDay?.id ?? newId();
    const writes: Parameters<typeof store.commit>[0] = [{ table: 'weights', id, data: { date, value: v, unit: props.unit } }];
    if (e && sameDay) writes.push({ table: 'weights', id: sameDay.id, data: null });
    void store.commit(writes);
    props.onClose();
  };

  return (
    <Sheet title={e ? 'Edit weight' : 'Add weight'} onClose={props.onClose}>
      <div className="grid2">
        <Field label="Date"><input type="date" value={date} onChange={(ev) => ev.target.value && setDate(ev.target.value)} /></Field>
        <Field label={`Weight (${props.unit})`}>
          <input inputMode="decimal" autoFocus value={value} onChange={(ev) => setValue(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && save()} />
        </Field>
      </div>
      {sameDay && <p className="note">{longDate(date)} already has {num(convertWeight(sameDay.value, sameDay.unit, props.unit), 1)} {props.unit}; saving replaces it.</p>}
      <div className="row end">
        {e && <button className="danger" onClick={() => { void store.commit([{ table: 'weights', id: e.id, data: null }]); props.onClose(); }}>Delete</button>}
        <button className="ghost" onClick={props.onClose}>Cancel</button>
        <button disabled={v === null} onClick={save}>Save</button>
      </div>
    </Sheet>
  );
}
