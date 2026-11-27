// Goals, units, the AI model, sync status, and a backup download.

import { useEffect, useState } from 'react';
import type { AiModel, WeightUnit } from '../../core/types.ts';
import { serverVersion } from '../api.ts';
import { store } from '../store.ts';
import { isSyncing, onSyncState, syncNow } from '../sync.ts';
import { parseNonNegative, settingsWrite, useSettings, useStore } from '../util.ts';
import { Confirm, Field } from './Sheet.tsx';

const MODELS: { id: AiModel; label: string; note: string }[] = [
  { id: 'haiku', label: 'Haiku', note: 'fastest, uses the least of your plan' },
  { id: 'sonnet', label: 'Sonnet', note: 'better with vague descriptions' },
  { id: 'opus', label: 'Opus', note: 'most capable, slowest' },
];

export function Settings() {
  const s = useStore();
  const settings = useSettings();
  const [goals, setGoals] = useState(() => Object.fromEntries(Object.entries(settings.goals).map(([k, v]) => [k, String(v)])));
  const [saved, setSaved] = useState(false);
  const [unpair, setUnpair] = useState(false);
  const [syncing, setSyncing] = useState(isSyncing());
  const [version, setVersion] = useState<Record<string, string> | null>(null);
  useEffect(() => onSyncState(() => setSyncing(isSyncing())), []);
  useEffect(() => { void serverVersion().then(setVersion); }, []);

  const parsed = Object.fromEntries(Object.entries(goals).map(([k, v]) => [k, parseNonNegative(v)]));
  const goalsValid = Object.values(parsed).every((v) => v !== null) && (parsed.calories ?? 0) > 0;
  const saveGoals = () => {
    if (!goalsValid) return;
    void store.commit(settingsWrite({ ...settings, goals: parsed as typeof settings.goals }));
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  const set = <K extends 'weightUnit' | 'aiModel'>(k: K, v: K extends 'weightUnit' ? WeightUnit : AiModel) =>
    void store.commit(settingsWrite({ ...settings, [k]: v }));

  const m = s.meta;
  const download = () => {
    const blob = new Blob([JSON.stringify({ format: 'macros-backup', exportedAt: new Date().toISOString(), rows: store.allRows() })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `macros-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="screen">
      <div className="card">
        <h3>Daily goals</h3>
        <div className="grid3">
          {(['calories', 'protein', 'carbs', 'fat', 'fiber'] as const).map((k) => (
            <Field key={k} label={k === 'calories' ? 'Calories' : `${k[0].toUpperCase()}${k.slice(1)} (g)`} hint={k !== 'calories' ? '0 = no goal' : undefined}>
              <input inputMode="numeric" value={goals[k]} onChange={(e) => setGoals({ ...goals, [k]: e.target.value })} />
            </Field>
          ))}
        </div>
        <div className="row end">
          {saved && <span className="note">Saved</span>}
          <button disabled={!goalsValid} onClick={saveGoals}>Save goals</button>
        </div>
      </div>

      <div className="card">
        <h3>Weight unit</h3>
        <div className="seg">
          {(['lb', 'kg'] as const).map((u) => (
            <button key={u} className={settings.weightUnit === u ? 'on' : ''} onClick={() => set('weightUnit', u)}>{u}</button>
          ))}
        </div>
        <p className="muted small">Weights are kept as entered and shown converted.</p>
      </div>

      <div className="card">
        <h3>AI model</h3>
        <div className="choices">
          {MODELS.map((x) => (
            <label key={x.id} className="choice">
              <input type="radio" name="model" checked={settings.aiModel === x.id} onChange={() => set('aiModel', x.id)} />
              <span><b>{x.label}</b> <small className="muted">{x.note}</small></span>
            </label>
          ))}
        </div>
        <p className="muted small">AI entry runs on the server with your Claude plan. It arrives in the next step.</p>
      </div>

      <div className="card">
        <h3>Sync</h3>
        <dl className="facts">
          <dt>This device</dt><dd>{m.deviceName || '—'}</dd>
          <dt>Status</dt><dd>{syncing ? 'Syncing…' : m.lastError ? m.lastError : 'Up to date'}</dd>
          <dt>Waiting to send</dt><dd>{store.outbox.size} change{store.outbox.size === 1 ? '' : 's'}</dd>
          <dt>Last sync</dt><dd>{m.lastSync ? new Date(m.lastSync).toLocaleString() : 'never'}</dd>
          <dt>Records here</dt><dd>{store.count().toLocaleString()}</dd>
          {m.rejected > 0 && (<><dt>Refused by server</dt><dd>{m.rejected} ({m.rejectedReason})</dd></>)}
          <dt>Server version</dt><dd>{version?.commit ? `${version.commit.slice(0, 7)} ${version.subject ?? ''}` : version ? 'dev' : 'unreachable'}</dd>
        </dl>
        <div className="row wrap">
          <button onClick={() => void syncNow()} disabled={syncing}>Sync now</button>
          <button className="ghost" onClick={download}>Download backup</button>
          <button className="danger" onClick={() => setUnpair(true)}>Unpair device</button>
        </div>
      </div>

      {unpair && (
        <Confirm
          title="Unpair this device?"
          message={store.outbox.size
            ? `${store.outbox.size} change(s) haven't reached the server yet and would be lost. Sync first.`
            : 'Its copy of the data is removed. Everything stays on the server; pair again to get it back.'}
          action="Unpair"
          onConfirm={() => void store.wipe().then(() => location.reload())}
          onClose={() => setUnpair(false)}
        />
      )}
    </div>
  );
}
