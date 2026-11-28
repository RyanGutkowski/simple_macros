// Whether this device can open the app offline: the service worker is active and its saved copy has
// the page and every file that page needs. Read from the service worker's cache, so it's
// what will really be there in airplane mode.

import { useEffect, useState } from 'react';

export type OfflineStatus =
  | { state: 'checking' }
  | { state: 'unsupported' }
  | { state: 'dev' }
  | { state: 'saving' }
  | { state: 'missing'; why: string }
  | { state: 'ready'; version: string; savedAt: Date | null };

async function check(): Promise<OfflineStatus> {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return { state: 'unsupported' };
  if (!import.meta.env.PROD) return { state: 'dev' };
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return { state: 'missing', why: 'not set up yet: open the app once with a connection' };
  if (reg.installing || !reg.active) return { state: 'saving' };
  const key = (await caches.keys()).filter((k) => k.startsWith('macros-')).pop();
  if (!key) return { state: 'saving' };
  const cache = await caches.open(key);
  const page = await cache.match('/');
  if (!page) return { state: 'missing', why: 'the page isn’t saved yet' };
  // Offline, the saved page opens with the files it names, so each of those must be saved too.
  const html = await page.clone().text();
  const needed = [...new Set(html.match(/\/assets\/[^"'\s)]+/g) ?? [])];
  for (const p of needed) {
    if (!(await cache.match(p))) {
      return reg.waiting ? { state: 'saving' } : { state: 'missing', why: 'not complete yet: reopen the app with a connection' };
    }
  }
  return { state: 'ready', version: key.slice('macros-'.length, 'macros-'.length + 7), savedAt: dateOf(page) };
}

function dateOf(res: Response): Date | null {
  const d = res.headers.get('date');
  return d ? new Date(d) : null;
}

export function useOfflineStatus(): OfflineStatus {
  const [status, setStatus] = useState<OfflineStatus>({ state: 'checking' });
  useEffect(() => {
    let alive = true;
    const refresh = () => void check().then((s) => alive && setStatus(s)).catch(() => alive && setStatus({ state: 'unsupported' }));
    refresh();
    const sw = navigator.serviceWorker;
    sw?.addEventListener('controllerchange', refresh);
    const timer = setInterval(refresh, 5000);
    return () => {
      alive = false;
      sw?.removeEventListener('controllerchange', refresh);
      clearInterval(timer);
    };
  }, []);
  return status;
}
