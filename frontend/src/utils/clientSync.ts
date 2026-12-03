// Keeps a copy of what ByteRush stores in the browser (progress, XP, preferences, playground code) on the ByteRush server in
// ~/ByteRush-Data. Browser storage belongs to one address: if the desktop app ever starts on a different port, or the browser data
// is cleared, everything comes back from that copy instead of looking lost. Only on your own computer (not on a public site).
const KEY_RE = /^(algocoach|byterush)-[\w-]{1,60}$/;
const NEVER = new Set(['algocoach-gemini-key', 'algocoach-gemini-model', 'algocoach-client']);
const MAX = 2_400_000;

export function readClientState(): Record<string, string> {
  const out: Record<string, string> = {};
  let size = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !KEY_RE.test(k) || NEVER.has(k)) continue;
      const v = localStorage.getItem(k);
      if (v === null) continue;
      size += k.length + v.length;
      if (size > MAX) break;
      out[k] = v;
    }
  } catch { /* storage unavailable */ }
  return out;
}

// Writes keys into browser storage. replace=false only fills keys that are missing here.
export function writeClientState(state: Record<string, string>, replace: boolean): number {
  let n = 0;
  try {
    for (const [k, v] of Object.entries(state)) {
      if (!KEY_RE.test(k) || NEVER.has(k) || typeof v !== 'string') continue;
      if (!replace && localStorage.getItem(k) !== null) continue;
      localStorage.setItem(k, v); n++;
    }
  } catch { /* storage full or unavailable */ }
  return n;
}

const withTimeout = (ms: number) => { const ac = new AbortController(); setTimeout(() => ac.abort(), ms); return ac.signal; };

// Before the app starts: fill in anything this browser is missing from the server's copy. Never blocks for long.
export async function hydrateClientState(): Promise<{ publicMode: boolean; restored: number }> {
  try {
    const h = await (await fetch('/api/health', { signal: withTimeout(1500) })).json();
    if (h.publicMode) return { publicMode: true, restored: 0 };
    const d = await (await fetch('/api/userdata/client', { signal: withTimeout(2000) })).json();
    if (d?.status !== 'ok' || !d.state) return { publicMode: false, restored: 0 };
    return { publicMode: false, restored: writeClientState(d.state as Record<string, string>, false) };
  } catch { return { publicMode: false, restored: 0 }; }
}

// After start: send a copy whenever something changed (checked every 10 s, and when the window is hidden or closed).
let last = '';
async function push(keepalive = false): Promise<void> {
  const state = readClientState();
  const body = JSON.stringify({ state });
  if (body === last) return;
  try {
    const r = await fetch('/api/userdata/client', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: keepalive && body.length < 60_000 });
    if (r.ok) last = body;
  } catch { /* offline: try again later */ }
}
export function startClientSync(): void {
  last = '';
  setInterval(() => void push(), 10_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void push(true); });
  window.addEventListener('pagehide', () => void push(true));
  setTimeout(() => void push(), 3000);
}
export const syncNow = (): Promise<void> => push();
