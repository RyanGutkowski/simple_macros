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

export interface Device {
  id: number;
  name: string;
  createdAt: number;
  lastSeen: number | null;
  current: boolean;
}

export async function listDevices(): Promise<Device[]> {
  const { status, body } = await call<Device[] & { error?: string }>('/api/clients');
  if (status !== 200) throw new Error((body as { error?: string }).error ?? `Server answered ${status}`);
  return body;
}

export async function removeDevice(id: number): Promise<void> {
  const res = await fetch(`/api/clients/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${store.meta.token}` } });
  if (res.status !== 204) throw new Error(`Server answered ${res.status}`);
}

export interface ItemMacros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

/** What to do with an item's food (see src/server/ai.ts). */
export type ItemKind = 'use' | 'update' | 'new';

/**
 * Claude's numbers are per serving (`serving` of `servingUnit`, what the food is saved with);
 * `amount` is how much was eaten, in that unit. `saved` is a matched food's own numbers per serving.
 */
export interface EstimateItem extends ItemMacros {
  name: string;
  brand?: string | null;
  /** Saved foods Claude considered and rejected, with why. */
  alternatives?: { foodId: string; why: string }[];
  kind: ItemKind;
  reason: string;
  foodId: string | null;
  serving: number;
  servingUnit: string;
  saved: ItemMacros | null;
  amount: number;
}

/** A photo for Claude: base64 JPEG. */
export interface MealPhoto {
  mediaType: 'image/jpeg';
  data: string;
}

/**
 * Shrinks a photo from the camera or gallery to at most 1568 px on its long side (as large as Claude
 * looks at) as JPEG, so a 12 MP phone photo goes up as a few hundred KB. Keeps the photo's rotation.
 */
export async function shrinkPhoto(file: Blob, max = 1568): Promise<{ photo: MealPhoto; url: string }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error("Couldn't read that picture. Try a JPEG or PNG photo.");
  });
  const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * k);
  canvas.height = Math.round(bitmap.height * k);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { photo: { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) }, url };
}

/** Claude's breakdown of a described or photographed meal (not saved). */
export async function estimateMeal(text: string, model: string, photo?: MealPhoto): Promise<{ items: EstimateItem[]; note: string; model: string }> {
  const { status, body } = await call<{ items?: EstimateItem[]; note?: string; model?: string; error?: string }>('/api/ai/estimate', {
    method: 'POST',
    body: JSON.stringify({ text, model, photo }),
  });
  if (status !== 200 || !body.items) throw new Error(body.error ?? `Server answered ${status}`);
  return { items: body.items, note: body.note ?? '', model: body.model ?? model };
}
