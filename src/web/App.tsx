import { useEffect, useState } from 'react';
import { localToday } from '../core/ops.ts';
import { store } from './store.ts';
import { isSyncing, onSyncState, OFFLINE, UNREACHABLE } from './sync.ts';
import { useStore } from './util.ts';
import { Diary } from './ui/Diary.tsx';
import { Foods } from './ui/Foods.tsx';
import { Pair } from './ui/Pair.tsx';
import { Settings } from './ui/Settings.tsx';
import { Weight } from './ui/Weight.tsx';

type Tab = 'diary' | 'foods' | 'weight' | 'settings';
const TABS: [Tab, string, string][] = [
  ['diary', 'Diary', '◷'],
  ['foods', 'Foods', '☰'],
  ['weight', 'Weight', '↗'],
  ['settings', 'Settings', '⚙'],
];

export function App() {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('diary');
  const [date, setDate] = useState(localToday);
  const [, setPaired] = useState(0);

  // Coming back to the app on a later day shows the new today.
  useEffect(() => {
    let last = localToday();
    const check = () => {
      const now = localToday();
      if (now !== last) { setDate(now); last = now; }
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  if (!s.meta.token) return <Pair onPaired={() => setPaired((n) => n + 1)} />;

  return (
    <div className="app">
      <header>
        <h1>{TABS.find((t) => t[0] === tab)![1]}</h1>
        <SyncDot onClick={() => setTab('settings')} />
      </header>
      <main>
        {tab === 'diary' && <Diary date={date} setDate={setDate} />}
        {tab === 'foods' && <Foods />}
        {tab === 'weight' && <Weight />}
        {tab === 'settings' && <Settings />}
      </main>
      <nav>
        {TABS.map(([id, label, icon]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            <span className="nav-icon">{icon}</span>
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function SyncDot(props: { onClick: () => void }) {
  useStore();
  const [syncing, setSyncing] = useState(isSyncing());
  useEffect(() => onSyncState(() => setSyncing(isSyncing())), []);
  const pending = store.outbox.size;
  const err = store.meta.lastError;
  const away = err === OFFLINE || err === UNREACHABLE;
  const state = syncing ? 'busy' : err && !away ? 'error' : away ? 'offline' : pending ? 'pending' : 'ok';
  const label = {
    busy: 'Syncing',
    offline: pending ? `Offline · ${pending} to send` : 'Offline',
    error: 'Sync problem',
    pending: `${pending} to send`,
    ok: 'Synced',
  }[state];
  return (
    <button className={`sync ${state}`} onClick={props.onClick} title={err ?? label}>
      <span className="dot" /> {label}
    </button>
  );
}
