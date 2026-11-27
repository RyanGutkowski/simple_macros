// Calls to the server other than sync.

import type { Food } from '../core/types.ts';
import { store } from './store.ts';

async function call<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(store.meta.token ? { authorization: `Bearer ${store.meta.token}` } : {}),
      ...init.headers,
    },
  });
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

export async function pair(code: string, name: string): Promise<string> {
  const { status, body } = await call<{ token?: string; error?: string }>('/api/pair', {
    method: 'POST',
    body: JSON.stringify({ code, name }),
  });
  if (status !== 200 || !body.token) throw new Error(body.error ?? `Server answered ${status}`);
  return body.token;
}

/** Open Food Facts through the server: the food (not saved), or null when it isn't known. */
export async function lookupBarcode(code: string): Promise<Food | null> {
  const { status, body } = await call<{ food?: Food; error?: string }>(`/api/barcode/${code}`);
  if (status === 404) return null;
  if (status !== 200 || !body.food) throw new Error(body.error ?? `Server answered ${status}`);
  return body.food;
}

export async function serverVersion(): Promise<Record<string, string> | null> {
  try {
    return (await call<Record<string, string>>('/api/version')).body;
  } catch {
    return null;
  }
}
