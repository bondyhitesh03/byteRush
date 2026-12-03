// Small settings kept in this browser (localStorage) that any component can read and that update everywhere at once.
import { useSyncExternalStore } from 'react';

const subs = new Map<string, Set<() => void>>();
const cache = new Map<string, string | null>();

function readRaw(key: string): string | null {
  if (cache.has(key)) return cache.get(key) ?? null;
  let v: string | null = null;
  try { v = localStorage.getItem(key); } catch { /* storage unavailable */ }
  cache.set(key, v);
  return v;
}
export function getPref<T>(key: string, fallback: T): T {
  const raw = readRaw(key);
  if (raw === null) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}
export function setPref<T>(key: string, value: T): void {
  const raw = JSON.stringify(value);
  cache.set(key, raw);
  try { localStorage.setItem(key, raw); } catch { /* storage unavailable */ }
  subs.get(key)?.forEach((f) => f());
}
export function usePref<T>(key: string, fallback: T): [T, (v: T) => void] {
  const raw = useSyncExternalStore(
    (f) => { if (!subs.has(key)) subs.set(key, new Set()); subs.get(key)!.add(f); return () => { subs.get(key)?.delete(f); }; },
    () => readRaw(key),
  );
  let value = fallback;
  if (raw !== null) { try { value = JSON.parse(raw) as T; } catch { /* keep the fallback */ } }
  return [value, (v: T) => setPref(key, v)];
}

export const PREF = {
  focusOn: 'byterush-focus-on',
  focusMinutes: 'byterush-focus-minutes',
  breakMinutes: 'byterush-break-minutes',
  focusSound: 'byterush-focus-sound',
  focusState: 'byterush-focus-state',
  updateCheck: 'byterush-update-check',
  updateDismissed: 'byterush-update-dismissed',
  // Editor (Settings → Editor)
  fontSize: 'byterush-editor-font',
  minimap: 'byterush-editor-minimap',
  wordWrap: 'byterush-editor-wrap',
  stickyScroll: 'byterush-editor-sticky',
  bracketColors: 'byterush-editor-brackets',
  autoSave: 'byterush-editor-autosave',
  inlineAi: 'byterush-inline-ai',
  split: 'byterush-split',
  runLimit: 'byterush-run-limit',
} as const;
