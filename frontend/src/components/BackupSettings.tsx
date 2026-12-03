import { useEffect, useRef, useState } from 'react';
import { getAutoBackup, getBackup, listAutoBackups, restoreBackup, type AutoBackup, type Backup } from '../services/api';
import { readClientState, writeClientState, syncNow } from '../utils/clientSync';
import { saveFile } from '../utils/download';

const LANG_NAMES: Record<string, string> = { java: 'Java', python: 'Python', c: 'C', cpp: 'C++', js: 'JavaScript' };
const KIND_NAMES: Record<string, string> = { history: 'questions', notebook: 'notebook', notes: 'notes', snapshots: 'code history' };
const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

function describe(b: Backup): string[] {
  const out: string[] = [];
  for (const d of b.docs) {
    const n = Array.isArray(d.data) ? d.data.length : Array.isArray((d.data as { items?: unknown[] })?.items) ? (d.data as { items: unknown[] }).items.length : 0;
    if (n) out.push(`${LANG_NAMES[d.lang] ?? d.lang} ${KIND_NAMES[d.kind] ?? d.kind}: ${n}`);
  }
  if (b.projects?.length) out.push(`Projects: ${b.projects.length}`);
  if (b.client && Object.keys(b.client).length) out.push(`Progress, XP, settings and playground code: ${b.client['algocoach-progress'] ? 'yes' : 'partly'}`);
  return out;
}

// Settings → Backup & restore. One file with everything (never your API key), daily automatic copies, and a safe restore.
export default function BackupSettings({ publicMode }: { publicMode: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ backup: Backup; from: string } | null>(null);
  const [autos, setAutos] = useState<AutoBackup[]>([]);
  const [folder, setFolder] = useState('');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!publicMode) void listAutoBackups().then((r) => { setAutos(r.items); setFolder(r.folder); }); }, [publicMode]);

  const download = async () => {
    setBusy(true); setMsg(null);
    await syncNow();
    const r = await getBackup();
    if (!r.ok) { setBusy(false); setMsg({ ok: false, text: r.message }); return; }
    const backup: Backup = { ...r.backup, client: readClientState() }; // this browser's copy is the newest
    const name = `byterush-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const saved = await saveFile(name, JSON.stringify(backup), 'application/json');
    setBusy(false);
    if (saved !== 'cancelled') setMsg({ ok: true, text: `✓ Saved ${name}. Keep it somewhere safe (a USB stick or cloud drive).` });
  };

  const pick = async (f: File) => {
    setMsg(null);
    if (f.size > 60_000_000) { setMsg({ ok: false, text: 'That file is too big to be a ByteRush backup.' }); return; }
    try {
      const b = JSON.parse(await f.text()) as Backup;
      if (b?.format !== 'byterush-backup' || !Array.isArray(b.docs)) { setMsg({ ok: false, text: "That file isn't a ByteRush backup." }); return; }
      setPending({ backup: b, from: f.name });
    } catch { setMsg({ ok: false, text: "That file isn't a ByteRush backup (it isn't valid JSON)." }); }
  };
  const pickAuto = async (name: string) => {
    setMsg(null);
    const b = await getAutoBackup(name);
    if (!b) { setMsg({ ok: false, text: 'That backup could not be read.' }); return; }
    setPending({ backup: b, from: name });
  };

  const restore = async () => {
    if (!pending) return;
    setBusy(true); setMsg(null);
    const r = await restoreBackup(pending.backup);
    if (!r.ok) { setBusy(false); setMsg({ ok: false, text: r.message }); return; }
    writeClientState(pending.backup.client ?? {}, true);
    setMsg({ ok: true, text: `✓ Restored. ${r.safetyCopy ? `Your previous data was saved first as ${r.safetyCopy}. ` : ''}${r.skipped.length ? `Skipped: ${r.skipped.join('; ')}. ` : ''}Reloading…` });
    setTimeout(() => window.location.reload(), 1600);
  };

  return (
    <div className="card">
      <h3>💾 Backup &amp; restore</h3>
      <p className="muted">One file with your questions, notebook, notes, code history{publicMode ? '' : ', projects'}, progress, XP and settings for every language. Your API key is never included.</p>
      <div className="row">
        <button className="primary" onClick={() => void download()} disabled={busy}>{busy && !pending ? 'Preparing…' : '⬇ Download backup'}</button>
        <button onClick={() => file.current?.click()} disabled={busy}>⬆ Restore from a file…</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
      </div>
      {!publicMode && (
        <details className="backup-autos">
          <summary>Automatic backups {autos.length ? `(${autos.length})` : ''}</summary>
          <p className="muted small">ByteRush saves a copy every day and keeps a week of them{folder ? <> in <code>{folder}</code></> : null}. A copy is also made before every restore.</p>
          {!autos.length && <p className="muted small">None yet. The first one is made a few seconds after ByteRush starts, once you have some data.</p>}
          {autos.map((a) => <div key={a.name} className="backup-row"><span>{a.name.startsWith('auto-') ? '🗓' : '↩'} {new Date(a.createdAt).toLocaleString()} <small className="muted">{kb(a.size)}</small></span><button onClick={() => void pickAuto(a.name)} disabled={busy}>Restore…</button></div>)}
        </details>
      )}
      {pending && (
        <div className="hint">
          <b>Restore “{pending.from}”?</b> {pending.backup.createdAt && <span className="muted">Made {new Date(pending.backup.createdAt).toLocaleString()}.</span>}
          <ul className="steps">{describe(pending.backup).map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="small">This replaces your current questions, notebook, notes and code history for the languages in the backup. Projects are added next to yours (never overwritten).{publicMode ? '' : ' A copy of your current data is saved first, so you can undo this.'}</p>
          <div className="row"><button className="primary" onClick={() => void restore()} disabled={busy}>{busy ? 'Restoring…' : 'Restore'}</button><button onClick={() => setPending(null)} disabled={busy}>Cancel</button></div>
        </div>
      )}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </div>
  );
}
