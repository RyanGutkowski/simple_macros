// Barcode scanning with the camera. Uses the browser's own BarcodeDetector when it has one
// (Chrome on Android), otherwise a bundled decoder (served by our server, so it works offline).
// A food already in the database is found offline; a new one is looked up in Open Food Facts
// through the server.

import { useEffect, useRef, useState } from 'react';
import { saveFood } from '../../core/ops.ts';
import type { Food } from '../../core/types.ts';
import { lookupBarcode } from '../api.ts';
import { store } from '../store.ts';
import { Field, Sheet } from './Sheet.tsx';

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

async function makeDetector(): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (native) {
    try {
      return new native({ formats: FORMATS });
    } catch { /* fall through to the bundled one */ }
  }
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
  return new BarcodeDetector({ formats: FORMATS as never });
}

export function Scanner(props: {
  onClose: () => void;
  onFood: (id: string) => void;
  onNew: (initial: Partial<Food>, note: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState('Starting the camera…');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const done = useRef(false);

  const handle = async (code: string) => {
    if (done.current) return;
    done.current = true;
    setBusy(true);
    const known = store.list('foods').find((f) => f.barcode === code);
    if (known) return props.onFood(known.id);
    if (!navigator.onLine) {
      return props.onNew({ barcode: code, source: 'barcode' }, `You're offline, so ${code} can't be looked up. Enter it by hand; it's saved with the barcode for next time.`);
    }
    setStatus(`Looking up ${code}…`);
    try {
      const food = await lookupBarcode(code);
      if (!food) return props.onNew({ barcode: code, source: 'barcode' }, `${code} isn't in Open Food Facts. Enter it by hand.`);
      const writes = saveFood(null, food);
      await store.commit(writes);
      props.onFood(writes[0].id);
    } catch (e) {
      props.onNew({ barcode: code, source: 'barcode' }, `Lookup failed (${(e as Error).message}). Enter it by hand.`);
    }
  };

  useEffect(() => {
    let stream: MediaStream | undefined;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (stop) return;
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const detector = await makeDetector();
        setStatus('Point the camera at a barcode');
        while (!stop && !done.current) {
          if (v.readyState >= 2) {
            const found = await detector.detect(v).catch(() => []);
            const code = found.find((b) => /^\d{6,14}$/.test(b.rawValue))?.rawValue;
            if (code) {
              navigator.vibrate?.(60);
              void handle(code);
              break;
            }
          }
          await new Promise((r) => setTimeout(r, 150));
        }
      } catch (e) {
        setStatus(`Camera unavailable (${(e as Error).message}). Type the barcode instead.`);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <Sheet title="Scan barcode" onClose={props.onClose}>
      <div className="camera">
        <video ref={video} playsInline muted />
        <div className="aim" />
      </div>
      <p className="muted center">{status}</p>
      <Field label="Or type the barcode">
        <div className="row">
          <input inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && typed.length >= 6 && void handle(typed)} />
          <button disabled={busy || typed.length < 6} onClick={() => void handle(typed)}>Look up</button>
        </div>
      </Field>
    </Sheet>
  );
}
