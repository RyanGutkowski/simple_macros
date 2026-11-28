// Settings, in the app's style: goals, weight unit, the AI model, sync and backup status, paired
// devices, and data.

import { useEffect, useState } from 'react';
import type { AiModel, WeightUnit } from '../../core/types.ts';
import { listDevices, removeDevice, serverVersion, type Device } from '../api.ts';
import { useOfflineStatus } from '../offline.ts';
import { store } from '../store.ts';
import { isSyncing, onSyncState, syncNow } from '../sync.ts';
import { parseNonNegative, settingsWrite, useSettings, useStore } from '../util.ts';
import { Icon } from './icons.tsx';
import { Confirm, FloatField } from './Sheet.tsx';

const MODELS: { id: AiModel; label: string; note: string }[] = [
  { id: 'haiku', label: 'Haiku', note: 'Fastest; uses the least of your plan' },
  { id: 'sonnet', label: 'Sonnet', note: 'Better with vague descriptions' },
  { id: 'opus', label: 'Opus', note: 'Most capable, slowest' },
];

const GOALS: [keyof ReturnType<typeof useSettings>['goals'], string][] = [
  ['calories', 'Calories'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'], ['fiber', 'Fiber (g)'],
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
  const pending = store.outbox.size;
  const download = () => {
    const blob = new Blob([JSON.stringify({ format: 'macros-backup', exportedAt: new Date().toISOString(), rows: store.allRows() })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `macros-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="screen settings">
      <h3 className="label">Daily goals</h3>
      <div className="card">
        <div className="grid2">
          {GOALS.map(([k, label]) => (
            <FloatField key={k} label={label} inputMode="numeric" value={goals[k]} onChange={(e) => setGoals({ ...goals, [k]: e.target.value })} />
          ))}
        </div>
        <p className="muted small">Leave a macro at 0 for no goal; it won't get a bar on the diary.</p>
        <div className="actions">
          <button disabled={!goalsValid} onClick={saveGoals}>{saved ? 'Saved ✓' : 'Save goals'}</button>
        </div>
      </div>

      <h3 className="label">Weight unit</h3>
      <div className="chips">
        {(['lb', 'kg'] as const).map((u) => (
          <button key={u} className={`chip ${settings.weightUnit === u ? 'on' : ''}`} onClick={() => set('weightUnit', u)}>{u.toUpperCase()}</button>
        ))}
      </div>

      <h3 className="label">AI model</h3>
      <div className="card options">
        {MODELS.map((x) => (
          <button key={x.id} className={`option ${settings.aiModel === x.id ? 'on' : ''}`} onClick={() => set('aiModel', x.id)}>
            <span className="radio" />
            <span className="option-text"><b>{x.label}</b><span className="muted small">{x.note}</span></span>
          </button>
        ))}
        <p className="muted small">The default for AI entries; each entry can pick another. Runs on the server with your Claude plan.</p>
      </div>

      <h3 className="label">Sync</h3>
      <div className="card">
        <div className="status-lines">
          <StatusLine
            ok={pending === 0 && !!m.lastSync}
            title={pending === 0 ? 'Backed up to the server' : `${pending} change${pending === 1 ? '' : 's'} not backed up yet`}
            detail={pending === 0
              ? (m.lastSync ? `Everything on this device is on the server, as of ${when(m.lastSync)}.` : 'Not synced yet.')
              : `${m.lastError ? `${m.lastError}. ` : ''}They're saved on this device and go to the server once it's reachable.`}
          />
          <OfflineLine />
        </div>
        <dl className="facts">
          <dt>Status</dt><dd>{syncing ? 'Syncing…' : m.lastError ? m.lastError : 'Up to date'}</dd>
          <dt>Last sync</dt><dd>{m.lastSync ? when(m.lastSync) : 'never'}</dd>
          <dt>Records here</dt><dd>{store.count().toLocaleString()}</dd>
          {m.rejected > 0 && (<><dt>Refused by server</dt><dd>{m.rejected} ({m.rejectedReason})</dd></>)}
          <dt>Server version</dt><dd>{version?.commit ? `${version.commit.slice(0, 7)} ${version.subject ?? ''}` : version ? 'dev' : 'unreachable'}</dd>
        </dl>
        <div className="actions">
          <button onClick={() => void syncNow()} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
        </div>
      </div>

      <h3 className="label">Devices</h3>
      <Devices onRemovedSelf={() => void store.wipe().then(() => location.reload())} />

      <h3 className="label">Data</h3>
      <div className="card">
        <p className="muted small">A copy of everything on this device, as one file. The server also backs up nightly.</p>
        <div className="actions">
          <button className="outline" onClick={download}>Download backup</button>
          <button className="outline danger-text" onClick={() => setUnpair(true)}>Unpair this device</button>
        </div>
      </div>

      {unpair && (
        <Confirm
          title="Unpair this device?"
          message={pending
            ? `${pending} change(s) haven't reached the server yet and would be lost. Sync first.`
            : 'Its copy of the data is removed. Everything stays on the server; pair again to get it back.'}
          action="Unpair"
          onConfirm={() => void store.wipe().then(() => location.reload())}
          onClose={() => setUnpair(false)}
        />
      )}
    </div>
  );
}

/** Paired devices, from the server. Removing one stops its access at once. */
function Devices(props: { onRemovedSelf: () => void }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Device | null>(null);
  const load = () => listDevices().then((d) => { setDevices(d); setError(null); }).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  return (
    <div className="card">
      {error && <p className="muted small">Can't list devices right now ({error === 'Failed to fetch' ? "can't reach the server" : error}).</p>}
      {!devices && !error && <p className="muted small">Loading…</p>}
      {devices?.map((d) => (
        <div key={d.id} className="device">
          <div className="entry-main">
            <span className="entry-name">{d.name}{d.current && <span className="tag-inline">this device</span>}</span>
            <span className="entry-sub">Paired {when(d.createdAt)} · last seen {d.lastSeen ? when(d.lastSeen) : 'never'}</span>
          </div>
          <button className="icon trash" aria-label={`Remove ${d.name}`} onClick={() => setRemoving(d)}><Icon name="trash" /></button>
        </div>
      ))}
      <p className="muted small">To add a device, run <code>docker exec macros macros pairing-code</code> on the server.</p>
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          message={removing.current
            ? 'This is the device you are using. It is unpaired at once and its copy of the data is cleared (unsent changes would be lost); pair again with a new code.'
            : 'It stops syncing at once. Anything it hadn\'t sent yet stays on it; pair it again with a new code to bring it back.'}
          action="Remove"
          onConfirm={() => void removeDevice(removing.id)
            .then(() => (removing.current ? props.onRemovedSelf() : load()))
            .catch((e: Error) => setError(e.message))}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/** "7:14 PM today", "7:14 PM yesterday", or the date. */
function when(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} yesterday`;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function StatusLine(props: { ok: boolean | null; title: string; detail: string }) {
  return (
    <div className="status-line">
      <span className={`status-dot ${props.ok === null ? 'wait' : props.ok ? 'ok' : 'warn'}`} />
      <div>
        <b>{props.title}</b>
        {props.detail && <p className="muted small">{props.detail}</p>}
      </div>
    </div>
  );
}

function OfflineLine() {
  const o = useOfflineStatus();
  switch (o.state) {
    case 'ready':
      return <StatusLine ok title="Ready for offline" detail={`This device has the app saved (version ${o.version}${o.savedAt ? `, saved ${when(o.savedAt.getTime())}` : ''}). It opens and works without a connection.`} />;
    case 'saving':
      return <StatusLine ok={null} title="Saving for offline…" detail="A new version is being saved on this device. Keep the app open with a connection for a moment." />;
    case 'missing':
      return <StatusLine ok={false} title="Not ready for offline" detail={`The offline copy is ${o.why}.`} />;
    case 'dev':
      return <StatusLine ok={null} title="Offline copy: off in development" detail="Only the built app saves itself for offline." />;
    case 'unsupported':
      return <StatusLine ok={false} title="Offline not available" detail="This browser can't keep an offline copy." />;
    default:
      return <StatusLine ok={null} title="Checking offline copy…" detail="" />;
  }
}
