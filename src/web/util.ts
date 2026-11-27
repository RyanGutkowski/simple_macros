// Small helpers for the UI: reading the store from React, and formatting.

import { useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, SETTINGS_ID, type Settings, type WeightUnit } from '../core/types.ts';
import type { Write } from '../core/ops.ts';
import { store } from './store.ts';

/** Re-renders when the store changes. */
export function useStore(): typeof store {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

export function useSettings(): Settings {
  useStore();
  const s = store.get('settings', SETTINGS_ID);
  return s ? { ...DEFAULT_SETTINGS, ...s, goals: { ...DEFAULT_SETTINGS.goals, ...s.goals }, graph: { ...DEFAULT_SETTINGS.graph, ...s.graph } } : DEFAULT_SETTINGS;
}

export function settingsWrite(next: Settings): Write[] {
  return [{ table: 'settings', id: SETTINGS_ID, data: next }];
}

/** 1, 1.5, 0.25: no trailing zeros, at most `digits` decimals. */
export function num(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '0';
  return String(Number(v.toFixed(digits)));
}

export function kcal(v: number): string {
  return Math.round(v).toLocaleString();
}

export function grams(v: number): string {
  return `${v >= 10 ? Math.round(v) : num(v, 1)}g`;
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const LONG = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  const d = new Date(`${date}T00:00:00Z`);
  const t = new Date(`${today}T00:00:00Z`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return WEEKDAY.format(d);
}

export function longDate(date: string): string {
  return LONG.format(new Date(`${date}T00:00:00Z`));
}

const LB_PER_KG = 2.20462;

export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value;
  return from === 'kg' ? value * LB_PER_KG : value / LB_PER_KG;
}

/** Parses a positive number from a text field, or null. */
export function parsePositive(text: string): number | null {
  const v = Number(text.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function parseNonNegative(text: string): number | null {
  if (text.trim() === '') return 0;
  const v = Number(text.replace(',', '.'));
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * The old app's progress colors (ColorUtil): green at the goal, fading to red 25% away from it in
 * either direction. Protein only turns red when under its goal.
 */
export function ratioColor(ratio: number, protein = false): string {
  const t = protein && ratio >= 1 ? 0 : Math.min(Math.abs(ratio - 1) / 0.25, 1);
  return hsv((1 - t) * 120, 0.8, 0.85);
}

function hsv(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return `rgb(${f(5)}, ${f(3)}, ${f(1)})`;
}
