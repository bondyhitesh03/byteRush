import { useEffect, useRef, useState } from 'react';
import { PREF, getPref, setPref } from '../utils/prefs';

const DEFAULT = 1.4 / 2.4; // the original 1.4fr / 1fr layout
const clamp = (f: number) => Math.min(0.8, Math.max(0.3, f));
export function applySplit(f = getPref<number>(PREF.split, DEFAULT)): void {
  const v = clamp(Number.isFinite(f) ? f : DEFAULT);
  document.documentElement.style.setProperty('--split-l', `${v}fr`);
  document.documentElement.style.setProperty('--split-r', `${1 - v}fr`);
}

// The border between the code editor and the output side: drag it (or use ←/→ when it has focus) to resize. Double-click resets.
export default function SplitHandle() {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);
  useEffect(() => { applySplit(); }, []);
  const set = (f: number) => { const v = clamp(f); setPref(PREF.split, v); applySplit(v); };
  const start = (e: React.PointerEvent) => {
    const main = ref.current?.closest('main');
    if (!main) return;
    e.preventDefault();
    const box = main.getBoundingClientRect();
    setDrag(true); document.body.classList.add('splitting');
    const move = (ev: PointerEvent) => set((ev.clientX - box.left) / box.width);
    const up = () => { setDrag(false); document.body.classList.remove('splitting'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return <div ref={ref} className={`split-handle ${drag ? 'drag' : ''}`} role="separator" aria-orientation="vertical" aria-label="Resize the editor" tabIndex={0}
    title="Drag to resize · double-click to reset" onPointerDown={start} onDoubleClick={() => set(DEFAULT)}
    onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); set(getPref<number>(PREF.split, DEFAULT) + (e.key === 'ArrowLeft' ? -0.03 : 0.03)); } }} />;
}
