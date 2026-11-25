import { useEffect, useState, useSyncExternalStore } from 'react';
import { themeInfo, THEMES, type Palette } from '../utils/themes';

// A theme is one of the palettes, or "system" (Dark or Light, following the device).
export type Theme = Palette | 'system';
const KEY = 'algocoach-theme';
const isTheme = (v: unknown): v is Theme => v === 'system' || THEMES.some((t) => t.id === v);
const systemLight = () => window.matchMedia('(prefers-color-scheme: light)').matches;
const paletteOf = (t: Theme): Palette => (t === 'system' ? (systemLight() ? 'light' : 'dark') : t);

// The palette in use, readable by any component (the code editor uses it for its colours).
let current: Palette = 'dark';
const subs = new Set<() => void>();
const publish = (p: Palette) => { if (p !== current) { current = p; subs.forEach((f) => f()); } };
export function usePalette(): Palette {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => current);
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => { try { const v = localStorage.getItem(KEY); return isTheme(v) ? v : 'dark'; } catch { return 'dark'; } });
  const [resolved, setResolved] = useState<'dark' | 'light'>(() => themeInfo(paletteOf(theme)).base);

  useEffect(() => {
    const apply = () => {
      const p = paletteOf(theme);
      const base = themeInfo(p).base;
      setResolved(base);
      document.documentElement.dataset.theme = base; // "dark" / "light": the base look
      if (p === 'dark' || p === 'light') delete document.documentElement.dataset.palette; else document.documentElement.dataset.palette = p; // the colours on top
      publish(p);
    };
    apply();
    try { localStorage.setItem(KEY, theme); } catch { /* storage unavailable */ }
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  return { theme, setTheme, resolved };
}
