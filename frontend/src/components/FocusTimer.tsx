import { useEffect, useRef, useState } from 'react';
import { PREF, getPref, setPref, usePref } from '../utils/prefs';

// Focus timer (Pomodoro): focus for N minutes, then a short break. Lives in the header when turned on in Settings.
// The running timer is stored as an end time, so it keeps going across tab switches and reloads.
type Mode = 'focus' | 'break';
interface TimerState { mode: Mode; endsAt: number | null; left: number; day: string; done: number }
const today = () => new Date().toLocaleDateString('en-CA');
const fresh = (mins: number): TimerState => ({ mode: 'focus', endsAt: null, left: mins * 60, day: today(), done: 0 });
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.18, 0.36].forEach((t, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = [660, 880, 990][i];
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.5);
      o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.55);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch { /* no audio */ }
}

export default function FocusTimer({ onToast }: { onToast: (text: string) => void }) {
  const [focusMin] = usePref(PREF.focusMinutes, 25);
  const [breakMin] = usePref(PREF.breakMinutes, 5);
  const [sound] = usePref(PREF.focusSound, true);
  const [st, setSt] = useState<TimerState>(() => { const s = getPref<TimerState | null>(PREF.focusState, null); return s && s.day === today() ? s : { ...fresh(focusMin), done: 0 }; });
  const [, tick] = useState(0);
  const save = (s: TimerState) => { setSt(s); setPref(PREF.focusState, s); };
  const stRef = useRef(st); stRef.current = st;

  const running = st.endsAt !== null;
  const left = running ? Math.max(0, Math.round((st.endsAt! - Date.now()) / 1000)) : st.left;
  const total = (st.mode === 'focus' ? focusMin : breakMin) * 60;

  useEffect(() => { if (!running && st.left !== total && (st.left > total || st.left === 0)) save({ ...st, left: total }); }, [total]); // a new length from Settings // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const s = stRef.current;
      if (s.endsAt === null) return;
      if (Date.now() >= s.endsAt) {
        if (sound) chime();
        if (s.mode === 'focus') {
          const done = (s.day === today() ? s.done : 0) + 1;
          onToast(`🎯 Focus session done (${done} today). Take a ${breakMin}-minute break.`);
          save({ mode: 'break', endsAt: Date.now() + breakMin * 60_000, left: breakMin * 60, day: today(), done });
        } else {
          onToast('☕ Break over. Ready for another focus session?');
          save({ ...s, mode: 'focus', endsAt: null, left: focusMin * 60 });
        }
      } else tick((t) => t + 1);
    }, 500);
    return () => clearInterval(id);
  }, [running, sound, focusMin, breakMin]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the time in the window title while it runs.
  useEffect(() => {
    const base = 'ByteRush';
    document.title = running ? `${st.mode === 'focus' ? '🎯' : '☕'} ${mmss(left)} · ${base}` : base;
  }, [running, left, st.mode]);
  useEffect(() => () => { document.title = 'ByteRush'; }, []);

  const toggle = () => save(running ? { ...st, endsAt: null, left } : { ...st, day: today(), done: st.day === today() ? st.done : 0, endsAt: Date.now() + left * 1000 });
  const reset = () => save({ ...st, mode: 'focus', endsAt: null, left: focusMin * 60 });
  const skip = () => save(st.mode === 'focus' ? { ...st, mode: 'break', endsAt: null, left: breakMin * 60 } : { ...st, mode: 'focus', endsAt: null, left: focusMin * 60 });

  // Alt + T starts / pauses from anywhere.
  const toggleRef = useRef(toggle); toggleRef.current = toggle;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyT') { e.preventDefault(); toggleRef.current(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const pct = total ? 1 - left / total : 0;
  return (
    <div className={`focus-timer ${st.mode} ${running ? 'running' : ''}`} title={`${st.mode === 'focus' ? 'Focus' : 'Break'} timer · ${st.day === today() ? st.done : 0} session${st.done === 1 ? '' : 's'} today · Alt+T to start or pause`}>
      <button className="focus-main" onClick={toggle} aria-label={running ? 'Pause the timer' : 'Start the timer'}>
        <svg viewBox="0 0 20 20" className="focus-ring" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" style={{ strokeDasharray: 50.27, strokeDashoffset: 50.27 * (1 - pct) }} /></svg>
        <span className="focus-time">{mmss(left)}</span><span className="focus-icon" aria-hidden="true">{running ? '⏸' : '▶'}</span>
      </button>
      <button className="focus-mini" onClick={skip} title={st.mode === 'focus' ? 'Skip to the break' : 'Skip the break'} aria-label="Skip">⏭</button>
      <button className="focus-mini" onClick={reset} title="Reset" aria-label="Reset the timer">↺</button>
      {(st.day === today() ? st.done : 0) > 0 && <span className="focus-count" aria-label={`${st.done} sessions today`}>{st.done}</span>}
    </div>
  );
}
