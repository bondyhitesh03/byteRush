import { useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import DiffView, { diffStats } from './DiffView';
import { deleteSnapshot, getSnapshot, listSnapshots, renameSnapshot, saveSnapshot, type Snapshot } from '../services/api';

const REASONS: Record<string, string> = { run: 'before a run', interval: 'auto-save', restore: 'before a restore', manual: 'saved by you', ai: 'before an AI change', format: 'before formatting', recover: 'recovered' };
const when = (iso: string) => {
  const d = new Date(iso); const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now'; if (mins < 60) return `${mins} min ago`; if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

// Saves a checkpoint of an editor now and then while you type (only when the code changed), plus on demand.
export function useAutoCheckpoint(key: string | null, code: string, everyMs = 120_000): (reason: string) => void {
  const last = useRef('');
  const latest = useRef(code);
  latest.current = code;
  useEffect(() => { last.current = ''; }, [key]);
  useEffect(() => {
    if (!key) return;
    const id = setInterval(() => {
      const c = latest.current;
      if (c.trim() && c !== last.current) { last.current = c; void saveSnapshot(key, c, 'interval'); }
    }, everyMs);
    return () => clearInterval(id);
  }, [key, everyMs]);
  return (reason: string) => {
    const c = latest.current;
    if (!key || !c.trim() || c === last.current) return;
    last.current = c; void saveSnapshot(key, c, reason);
  };
}

// 🕘 History: every checkpoint of this editor, a side-by-side diff with your current code, and Restore.
export default function CodeHistory({ storeKey, code, language, theme, title, onRestore, onClose }: {
  storeKey: string; code: string; language: string; theme: 'dark' | 'light'; title?: string; onRestore: (code: string) => void; onClose: () => void;
}) {
  const [items, setItems] = useState<Snapshot[] | null>(null);
  const [sel, setSel] = useState<Snapshot | null>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [onlyNamed, setOnlyNamed] = useState(false);
  const load = async () => setItems(await listSnapshots(storeKey));
  useEffect(() => { void load(); }, [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (s: Snapshot) => { setMsg(''); const full = await getSnapshot(s.id); if (full) setSel(full); else { setMsg('That checkpoint no longer exists.'); void load(); } };
  const saveNamed = async () => {
    if (!code.trim()) { setMsg('The editor is empty.'); return; }
    const r = await saveSnapshot(storeKey, code, 'manual', name.trim() || `Checkpoint ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    if (!r.ok) { setMsg(r.message); return; }
    setName(''); setMsg('✓ Checkpoint saved.'); void load();
  };
  const restore = async () => {
    if (!sel?.code) return;
    if (code.trim() && code !== sel.code) await saveSnapshot(storeKey, code, 'restore'); // your current code stays in history
    onRestore(sel.code); onClose();
  };
  const rename = async () => {
    if (!sel) return;
    const n = window.prompt('Name this checkpoint (leave empty to make it automatic again):', sel.name);
    if (n === null) return;
    if (await renameSnapshot(sel.id, n)) { setSel({ ...sel, name: n.trim(), auto: !n.trim() }); void load(); }
  };
  const remove = async () => {
    if (!sel || !window.confirm('Delete this checkpoint? This cannot be undone.')) return;
    await deleteSnapshot(sel.id); setSel(null); void load();
  };

  const shown = (items ?? []).filter((s) => !onlyNamed || !s.auto);
  const stats = sel?.code !== undefined ? diffStats(sel.code, code) : null;
  return (
    <Modal title={`🕘 Code history${title ? ` · ${title}` : ''}`} onClose={onClose} wide="x">
      <div className="hist-save">
        <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name a checkpoint, e.g. “works for small inputs”" onKeyDown={(e) => { if (e.key === 'Enter') void saveNamed(); }} />
        <button className="primary" onClick={() => void saveNamed()}>📌 Save checkpoint</button>
      </div>
      <p className="muted small">ByteRush saves a checkpoint before every run and every two minutes while you type (only when the code changed). Named checkpoints stay until you delete them; the newest 40 automatic ones are kept.</p>
      <div className="hist-layout">
        <div className="hist-list" role="listbox" aria-label="Checkpoints">
          <label className="switchrow small"><input type="checkbox" checked={onlyNamed} onChange={(e) => setOnlyNamed(e.target.checked)} /> Named only</label>
          {items === null && <div className="skel w80" />}
          {items && !shown.length && <p className="muted small">No checkpoints yet. Run your code or save one above.</p>}
          {shown.map((s) => (
            <button key={s.id} role="option" aria-selected={sel?.id === s.id} className={`hist-item ${sel?.id === s.id ? 'on' : ''}`} onClick={() => void open(s)}>
              <b>{s.name || (s.auto ? 'Auto' : 'Checkpoint')}</b> {!s.auto && <span className="chip">📌</span>}
              <small className="muted">{when(s.createdAt)} · {REASONS[s.reason] ?? s.reason} · {s.lines} lines</small>
            </button>
          ))}
        </div>
        <div className="hist-diff">
          {!sel && <div className="empty hist-empty"><div className="big">🕘</div><p>Pick a checkpoint to compare it with your current code.</p></div>}
          {sel?.code !== undefined && <>
            <div className="hist-bar">
              <span className="muted small">{stats && (stats.added || stats.removed) ? <>Your code now: <span className="ok">+{stats.added}</span> <span className="bad">−{stats.removed}</span> lines</> : 'Same as your current code.'}</span>
              <span className="row" style={{ margin: 0 }}>
                <button className="primary" onClick={() => void restore()} disabled={sel.code === code}>↩ Restore this version</button>
                <button onClick={() => void rename()}>Rename</button>
                <button onClick={() => void remove()}>Delete</button>
              </span>
            </div>
            <DiffView original={sel.code} modified={code} language={language} theme={theme} labels={[`checkpoint (${when(sel.createdAt)})`, 'your code now']} height="48vh" />
          </>}
        </div>
      </div>
      {msg && <p className={msg.startsWith('✓') ? 'ok' : 'err'}>{msg}</p>}
    </Modal>
  );
}
