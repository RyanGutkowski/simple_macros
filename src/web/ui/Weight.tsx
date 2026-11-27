// Weight log, laid out like the old app's: range and series chips, a two-axis graph (weight on the
// left in green, calories on the right in orange), latest and change, and all entries.
//
// Graph rules from the old app (WeightFragment): with Moving Avg on, each series is replaced by its
// average over the last N entries in the range; today's calories are left out (the day isn't over);
// a range with fewer than two weights also draws the weight before it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { dayTotals } from '../../core/macros.ts';
import { addDays, localToday, newId } from '../../core/ops.ts';
import type { DiaryEntry, Weight as WeightRow, WeightUnit } from '../../core/types.ts';
import type { WithId } from '../../core/macros.ts';
import { store } from '../store.ts';
import { convertWeight, kcal, longDate, num, parsePositive, settingsWrite, useSettings, useStore } from '../util.ts';
import { Icon } from './icons.tsx';
import { Confirm, Field, Sheet } from './Sheet.tsx';

const RANGES: [string, string, (today: string) => string | null][] = [
  ['W1', '1W', (t) => addDays(t, -7)],
  ['M1', '1M', (t) => addMonths(t, -1)],
  ['M3', '3M', (t) => addMonths(t, -3)],
  ['Y1', '1Y', (t) => addMonths(t, -12)],
  ['Y3', '3Y', (t) => addMonths(t, -36)],
  ['Y5', '5Y', (t) => addMonths(t, -60)],
  ['ALL', 'All', () => null],
];

function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

type Point = { date: string; value: number };

export function Weight() {
  const s = useStore();
  const settings = useSettings();
  const unit = settings.weightUnit;
  const g = settings.graph;
  const v = s.getVersion();
  const [editing, setEditing] = useState<WithId<WeightRow> | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WithId<WeightRow> | null>(null);
  const [panel, setPanel] = useState(false);
  const setGraph = (patch: Partial<typeof g>) => void store.commit(settingsWrite({ ...settings, graph: { ...g, ...patch } }));

  const all = useMemo(
    () => s.list('weights').map((w) => ({ ...w, value: convertWeight(w.value, w.unit, unit) })).sort((a, b) => a.date.localeCompare(b.date)),
    [v, unit],
  );
  const today = localToday();
  const cutoff = (RANGES.find((r) => r[0] === g.timeRange) ?? RANGES[2])[2](today);
  const inRange = all.filter((w) => cutoff === null || w.date >= cutoff);

  const calories = useMemo<Point[]>(() => {
    if (!g.showCalories) return [];
    const foods = new Map(s.list('foods').map((f) => [f.id, f]));
    const byDay = new Map<string, DiaryEntry[]>();
    for (const e of s.list('diary')) {
      if (e.date === today || (cutoff !== null && e.date < cutoff) || e.date > today) continue;
      (byDay.get(e.date) ?? byDay.set(e.date, []).get(e.date)!).push(e);
    }
    const recurring = s.list('recurring');
    const overrides = s.list('overrides');
    return [...byDay.entries()]
      .map(([date, diary]) => ({ date, value: dayTotals(date, { foods, diary, recurring, overrides }).calories }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [v, cutoff, today, g.showCalories]);

  let weights: Point[] = inRange;
  if (weights.length < 2 && cutoff !== null) {
    const prev = [...all].reverse().find((w) => w.date < cutoff);
    if (prev) weights = [prev, ...weights];
  }

  const latest = all[all.length - 1];
  const change = inRange.length >= 2 ? inRange[inRange.length - 1].value - inRange[0].value : null;
  const firstDates = [all[0]?.date, calories[0]?.date].filter((d): d is string => !!d).sort();
  const xStart = cutoff ?? firstDates[0] ?? today;

  return (
    <div className="screen">
      <div className="weight-head">
        <h3 className="label">Weight log</h3>
        <button className="icon gear" onClick={() => setPanel(!panel)} aria-label="Chart settings"><Icon name="gear" size={28} /></button>
        <button className="pill-button" onClick={() => setEditing('new')}>+ Log weight</button>
      </div>

      <div className="chips ranges">
        {RANGES.map(([id, label]) => (
          <button key={id} className={`chip ${g.timeRange === id ? 'on' : ''}`} onClick={() => setGraph({ timeRange: id })}>{label}</button>
        ))}
      </div>
      <div className="chips">
        <button className={`chip ${g.showWeight ? 'on' : ''}`} onClick={() => setGraph({ showWeight: !g.showWeight })}>Weight</button>
        <button className={`chip ${g.showCalories ? 'on' : ''}`} onClick={() => setGraph({ showCalories: !g.showCalories })}>Calories</button>
        <button className={`chip ${g.showMovingAverage ? 'on' : ''}`} onClick={() => setGraph({ showMovingAverage: !g.showMovingAverage })}>Moving Avg</button>
      </div>
      {panel && (
        <div className="card slider-panel">
          <span className="muted">Moving average</span>
          <input type="range" min={2} max={30} value={g.movingAverageDays}
            onChange={(e) => setGraph({ movingAverageDays: Number(e.target.value) })} />
          <span>{g.movingAverageDays} days</span>
        </div>
      )}

      <Chart
        weights={g.showWeight ? weights : []}
        calories={g.showCalories ? calories : []}
        ma={g.showMovingAverage ? g.movingAverageDays : 0}
        from={xStart}
        to={today}
        unit={unit}
      />

      <div className="weight-facts">
        <div>Latest:&nbsp; {latest ? <>{latest.value.toFixed(1)} {unit.toUpperCase()}&nbsp; ({latest.date})</> : 'No entries yet'}</div>
        <div>Change:&nbsp; {change === null ? '—' : <>{change > 0 ? '↑ ' : change < 0 ? '↓ ' : ''}{Math.abs(change).toFixed(1)} {unit.toUpperCase()} in range</>}</div>
      </div>

      <h3 className="label">All entries</h3>
      <div className="weight-rows">
        {all.length === 0 && <p className="empty">No weights yet.</p>}
        {[...all].reverse().map((w) => {
          const raw = s.list('weights').find((x) => x.id === w.id)!;
          return (
            <div key={w.id} className="weight-row">
              <span className="muted">{longDate(w.date)}</span>
              <b>{w.value.toFixed(1)} {unit}</b>
              <button className="icon" aria-label="Edit" onClick={() => setEditing(raw)}><Icon name="edit" /></button>
              <button className="icon trash" aria-label="Delete" onClick={() => setDeleting(raw)}><Icon name="trash" /></button>
            </div>
          );
        })}
      </div>

      {editing && <WeightSheet entry={editing === 'new' ? null : editing} unit={unit} onClose={() => setEditing(null)} />}
      {deleting && (
        <Confirm
          title="Delete Entry"
          message={`Delete the weight for ${longDate(deleting.date)}?`}
          action="Delete"
          onConfirm={() => void store.commit([{ table: 'weights', id: deleting.id, data: null }])}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** The old app's moving average: the mean of the last `n` points, ending at each point. */
function movingAverage(points: Point[], n: number): Point[] {
  return points.map((p, i) => {
    const slice = points.slice(Math.max(0, i - n + 1), i + 1);
    return { date: p.date, value: slice.reduce((a, b) => a + b.value, 0) / slice.length };
  });
}

/** Round, evenly spaced axis values covering lo..hi. */
function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 4, 5, 8, 10].map((m) => m * mag).find((x) => x >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-9; t += step) out.push(Number(t.toFixed(6)));
  return out;
}

/** A smooth path through the points (MPAndroidChart's cubic bezier, intensity 0.2). */
function cubicPath(pts: [number, number][]): string {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[Math.max(0, i - 2)], p1 = pts[i - 1], p2 = pts[i], p3 = pts[Math.min(pts.length - 1, i + 1)];
    const c1x = p1[0] + (p2[0] - p0[0]) * 0.2, c1y = p1[1] + (p2[1] - p0[1]) * 0.2;
    const c2x = p2[0] - (p3[0] - p1[0]) * 0.2, c2y = p2[1] - (p3[1] - p1[1]) * 0.2;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(360);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function Chart(props: { weights: Point[]; calories: Point[]; ma: number; from: string; to: string; unit: WeightUnit }) {
  const [box, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const both = props.weights.length > 0 && props.calories.length > 0;
  const H = 300, T = 12, B = 26, L = 54, R = both ? 58 : 14;

  const w = props.ma ? movingAverage(props.weights, props.ma) : props.weights;
  const c = props.ma ? movingAverage(props.calories, props.ma) : props.calories;
  const t0 = Date.parse(props.from), t1 = Math.max(Date.parse(props.to), t0 + 86_400_000);
  const x = (d: string) => L + ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - R);
  const scale = (pts: Point[], pad: number) => {
    const vals = pts.map((p) => p.value);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const p = Math.max((hi - lo) * 0.06, pad);
    return [lo - p, hi + p] as const;
  };
  const [wlo, whi] = w.length ? scale(w, 0.5) : [0, 1];
  const [clo, chi] = c.length ? scale(c, 25) : [0, 1];
  const yw = (val: number) => T + (1 - (val - wlo) / (whi - wlo)) * (H - T - B);
  const yc = (val: number) => T + (1 - (val - clo) / (chi - clo)) * (H - T - B);
  // Calories alone use the left axis.
  const leftTicks = w.length ? niceTicks(wlo, whi, 6) : c.length ? niceTicks(clo, chi, 7) : [];
  const leftY = w.length ? yw : yc;
  const rightTicks = both ? niceTicks(clo, chi, 8) : [];
  const days = (t1 - t0) / 86_400_000;
  const xTicks = [0.2, 0.5, 0.8].map((f) => new Date(t0 + f * (t1 - t0)).toISOString().slice(0, 10));
  const series = [
    ...(w.length ? [{ name: props.ma ? 'Weight MA' : 'Weight', cls: props.ma ? 'w-ma' : 'w', pts: w.map((p) => [x(p.date), yw(p.value)] as [number, number]) }] : []),
    ...(c.length ? [{ name: props.ma ? 'Calories MA' : 'Calories', cls: props.ma ? 'c-ma' : 'c', pts: c.map((p) => [x(p.date), yc(p.value)] as [number, number]) }] : []),
  ];

  const pick = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const t = t0 + ((clientX - r.left - L) / (W - L - R)) * (t1 - t0);
    let best: string | null = null;
    for (const p of [...w, ...c]) if (best === null || Math.abs(Date.parse(p.date) - t) < Math.abs(Date.parse(best) - t)) best = p.date;
    setHover(best);
  };
  const hw = hover ? w.find((p) => p.date === hover) : undefined;
  const hc = hover ? c.find((p) => p.date === hover) : undefined;

  return (
    <div className="chart" ref={box}>
      {!series.length ? <p className="empty">Nothing to show in this range.</p> : (
        <>
          {hover && (
            <div className="readout">
              <b>{longDate(hover)}</b>
              {hw && <span className="rw">{num(hw.value, 1)} {props.unit}</span>}
              {hc && <span className="rc">{kcal(hc.value)} kcal</span>}
            </div>
          )}
          <svg ref={svg} width={W} height={H} onPointerDown={(e) => pick(e.clientX)} onPointerMove={(e) => e.buttons && pick(e.clientX)} onPointerLeave={() => setHover(null)}>
            {leftTicks.map((t) => (
              <g key={`l${t}`}>
                <line x1={L} x2={W - R} y1={leftY(t)} y2={leftY(t)} className="grid" />
                <text x={L - 8} y={leftY(t) + 4} textAnchor="end" className={w.length ? 'axis-w' : 'axis-c'}>
                  {w.length ? t.toFixed(1) : kcal(t)}
                </text>
              </g>
            ))}
            {rightTicks.map((t) => (
              <text key={`r${t}`} x={W - R + 8} y={yc(t) + 4} className="axis-c">{kcal(t)}</text>
            ))}
            <line x1={L} x2={L} y1={T} y2={H - B} className="axis-line" />
            {both && <line x1={W - R} x2={W - R} y1={T} y2={H - B} className="axis-line c" />}
            <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="axis-line" />
            {series.map((sr) => (
              <g key={sr.cls}>
                {!props.ma && sr.pts.length > 1 && (
                  <path d={`${cubicPath(sr.pts)}L${sr.pts[sr.pts.length - 1][0]},${H - B}L${sr.pts[0][0]},${H - B}Z`} className={`fill-${sr.cls}`} />
                )}
                <path d={cubicPath(sr.pts)} className={`line-${sr.cls}`} />
                {sr.pts.length === 1 && <circle cx={sr.pts[0][0]} cy={sr.pts[0][1]} r={3} className={`dot-${sr.cls}`} />}
              </g>
            ))}
            {days >= 3 && xTicks.map((d) => (
              <text key={d} x={x(d)} y={H - 6} textAnchor="middle" className="axis">{MONTH_DAY.format(new Date(`${d}T00:00:00Z`))}</text>
            ))}
            {hover && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cursor" />}
          </svg>
          <div className="legend">
            {series.map((sr) => <span key={sr.cls}><i className={`sw-${sr.cls}`} /> {sr.name}</span>)}
          </div>
        </>
      )}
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
    <Sheet title={e ? 'Edit weight' : 'Log weight'} onClose={props.onClose}>
      <div className="grid2">
        <Field label="Date"><input type="date" value={date} onChange={(ev) => ev.target.value && setDate(ev.target.value)} /></Field>
        <Field label={`Weight (${props.unit})`}>
          <input inputMode="decimal" autoFocus value={value} onChange={(ev) => setValue(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && save()} />
        </Field>
      </div>
      {sameDay && <p className="note">{longDate(date)} already has {num(convertWeight(sameDay.value, sameDay.unit, props.unit), 1)} {props.unit}; saving replaces it.</p>}
      <div className="row end">
        <button className="ghost" onClick={props.onClose}>Cancel</button>
        <button disabled={v === null} onClick={save}>Save</button>
      </div>
    </Sheet>
  );
}
