import { useEffect, useState } from 'react';
import { localToday } from '../core/ops.ts';
import { store } from './store.ts';
import { useBackClose } from './back.ts';
import { isSyncing, onSyncState, OFFLINE, UNREACHABLE } from './sync.ts';
import { useStore } from './util.ts';
import { Diary } from './ui/Diary.tsx';
import { Foods } from './ui/Foods.tsx';
import { Icon, type IconName } from './ui/icons.tsx';
import { Pair } from './ui/Pair.tsx';
import { Settings } from './ui/Settings.tsx';
import { Weight } from './ui/Weight.tsx';

type Tab = 'diary' | 'foods' | 'weight' | 'settings';
const TABS: [Tab, string, IconName][] = [
  ['diary', 'Diary', 'home'],
  ['foods', 'Foods', 'food'],
  ['weight', 'Weight', 'chart'],
  ['settings', 'Settings', 'gear'],
];

export function App() {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('diary');
  const [date, setDate] = useState(localToday);
  const [, setPaired] = useState(0);
  // Back from another tab goes to the Diary before it leaves the app.
  useBackClose(() => setTab('diary'), tab !== 'diary');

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
      <SyncBadge onClick={() => setTab('settings')} />
      <main>
        {tab === 'diary' && <Diary date={date} setDate={setDate} />}
        {tab === 'foods' && <Foods />}
        {tab === 'weight' && <Weight />}
        {tab === 'settings' && <Settings />}
      </main>
      <nav>
        {TABS.map(([id, label, icon]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)} aria-label={label}>
            <Icon name={icon} size={28} />
            {tab === id && <span>{label}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** Shown only when something isn't synced: changes waiting, offline, or a problem. */
function SyncBadge(props: { onClick: () => void }) {
  useStore();
  const [syncing, setSyncing] = useState(isSyncing());
  useEffect(() => onSyncState(() => setSyncing(isSyncing())), []);
  const pending = store.outbox.size;
  const err = store.meta.lastError;
  const away = err === OFFLINE || err === UNREACHABLE;
  const state = err && !away ? 'error' : away ? 'offline' : pending ? 'pending' : 'ok';
  if (state === 'ok' && !syncing) return null;
  if (state === 'ok') return null;
  const label = {
    offline: pending ? `Offline · ${pending} to send` : 'Offline',
    error: 'Sync problem',
    pending: `${pending} to send`,
  }[state];
  return (
    <button className={`sync ${state}`} onClick={props.onClick} title={err ?? label}>
      <span className="dot" /> {label}
    </button>
  );
}
