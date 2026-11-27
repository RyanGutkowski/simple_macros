// First run on a device: trade a pairing code from the server for this device's token.

import { useState } from 'react';
import { pair } from '../api.ts';
import { store } from '../store.ts';
import { syncNow } from '../sync.ts';
import { Field } from './Sheet.tsx';

function guessName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return /Pixel [\w ]+/.exec(ua)?.[0]?.trim() ?? 'Android phone';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  if (/Windows/i.test(ua)) return 'Windows PC';
  return 'Browser';
}

export function Pair(props: { onPaired: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState(guessName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const token = await pair(code, name.trim() || 'device');
      await store.setMeta({ token, deviceName: name.trim() || 'device', cursor: 0 });
      void syncNow();
      props.onPaired();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pair">
      <h1>Macros</h1>
      <p className="muted">Pair this device with your server. On the server, run:</p>
      <pre>docker exec macros macros pairing-code</pre>
      <Field label="Pairing code">
        <input autoFocus autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void go()} />
      </Field>
      <Field label="Name for this device">
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void go()} />
      </Field>
      {error && <p className="error">{error}</p>}
      <button disabled={busy || code.trim().length < 4} onClick={() => void go()}>{busy ? 'Pairing…' : 'Pair'}</button>
    </div>
  );
}
