import { useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { createFolder, createNote, getNote } from '../services/api';
import { saveFile } from '../utils/download';
import { LANGS, starterFor, type QLang } from '../utils/languages';
import type { Folder, NoteSummary } from '../types/notebook';

// A question pack: notebook questions in one .json file you can send to a friend, who imports it into their notebook.
export interface Pack {
  format: 'byterush-pack'; version: 1; name: string; lang: QLang; createdAt: string; includesCode: boolean;
  questions: { question: string; code?: string; stdin?: string; folder?: string; starred?: boolean }[];
}
const MAX = 300;
const isLang = (v: unknown): v is QLang => typeof v === 'string' && v in LANGS;

export function parsePack(text: string): Pack | string {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return "That file isn't a question pack (it isn't valid JSON)."; }
  const p = o as Partial<Pack>;
  if (!p || p.format !== 'byterush-pack' || !Array.isArray(p.questions)) return "That file isn't a ByteRush question pack.";
  const questions = p.questions.slice(0, MAX).filter((q) => q && typeof q.question === 'string' && q.question.trim().length >= 3).map((q) => ({
    question: q.question.slice(0, 20000), code: typeof q.code === 'string' ? q.code.slice(0, 20000) : undefined,
    stdin: typeof q.stdin === 'string' ? q.stdin.slice(0, 5000) : undefined, folder: typeof q.folder === 'string' ? q.folder.slice(0, 40) : undefined, starred: q.starred === true,
  }));
  if (!questions.length) return 'This pack has no questions in it.';
  return { format: 'byterush-pack', version: 1, name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : 'Shared questions',
    lang: isLang(p.lang) ? p.lang : 'java', createdAt: typeof p.createdAt === 'string' ? p.createdAt : '', includesCode: Boolean(p.includesCode), questions };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'questions';

// ---------- Share ----------
export function SharePack({ lang, list, folders, currentId, onClose }: { lang: QLang; list: NoteSummary[]; folders: Folder[]; currentId?: string; onClose: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(currentId ? [currentId] : list.map((i) => i.id)));
  const [name, setName] = useState(() => (currentId ? list.find((i) => i.id === currentId)?.title.slice(0, 40) : '') || `My ${LANGS[lang].name} questions`);
  const [withCode, setWithCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setMany = (ids: string[], on: boolean) => setPicked((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? 'General';

  const share = async () => {
    if (!picked.size) { setMsg('Pick at least one question.'); return; }
    setBusy(true); setMsg('');
    const ids = list.filter((i) => picked.has(i.id)).map((i) => i.id);
    const notes = (await Promise.all(ids.map((id) => getNote(id)))).filter((n) => n !== null);
    const pack: Pack = { format: 'byterush-pack', version: 1, name: name.trim() || 'Shared questions', lang, createdAt: new Date().toISOString(), includesCode: withCode,
      questions: notes.map((n) => ({ question: n.question, folder: folderName(n.folderId), starred: n.starred, ...(withCode ? { code: n.code, stdin: n.stdin } : {}) })) };
    const r = await saveFile(`${slug(pack.name)}.byterush-pack.json`, JSON.stringify(pack, null, 2), 'application/json');
    setBusy(false);
    if (r === 'cancelled') return;
    setMsg(`✓ Saved ${pack.questions.length} question${pack.questions.length === 1 ? '' : 's'}. Send the file to a friend; they import it from their Notebook.`);
  };

  return (
    <Modal title="📤 Share a question pack" onClose={onClose}>
      <label className="qp-label">Pack name<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
      <div className="qp-bar"><b>{picked.size}</b> of {list.length} selected
        <button onClick={() => setMany(list.map((i) => i.id), true)}>All</button><button onClick={() => setPicked(new Set())}>None</button></div>
      <div className="qp-list">
        {folders.map((f) => {
          const inside = list.filter((i) => i.folderId === f.id);
          if (!inside.length) return null;
          const all = inside.every((i) => picked.has(i.id));
          return (
            <div key={f.id}>
              <label className="qp-folder"><input type="checkbox" checked={all} onChange={() => setMany(inside.map((i) => i.id), !all)} /> 📁 {f.name} <small className="muted">{inside.length}</small></label>
              {inside.map((i) => <label key={i.id} className="qp-item"><input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle(i.id)} /> <span className="nb-num">Q{i.number}</span> {i.title}</label>)}
            </div>
          );
        })}
      </div>
      <label className="qp-check"><input type="checkbox" checked={withCode} onChange={(e) => setWithCode(e.target.checked)} /> Include my code and input <small className="muted">(off = questions only, so your friend solves them fresh)</small></label>
      <div className="row"><button className="primary" onClick={() => void share()} disabled={busy || !picked.size}>{busy ? 'Saving…' : '📤 Save pack file'}</button><button onClick={onClose}>Close</button></div>
      {msg && <p className={msg.startsWith('✓') ? 'ok' : 'err'}>{msg}</p>}
    </Modal>
  );
}

// ---------- Import ----------
export function ImportPack({ lang, folders, onClose, onImported }: { lang: QLang; folders: Folder[]; onClose: () => void; onImported: (folderId: string) => void }) {
  const [pack, setPack] = useState<Pack | null>(null);
  const [problem, setProblem] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [dest, setDest] = useState<string>('__new');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const read = async (f: File | undefined) => {
    if (!f) return;
    setProblem(''); setDone('');
    if (f.size > 5_000_000) { setProblem('That file is too big for a question pack.'); return; }
    const p = parsePack(await f.text());
    if (typeof p === 'string') { setProblem(p); setPack(null); return; }
    setPack(p); setPicked(new Set(p.questions.map((_, i) => i)));
  };
  const sameLang = pack?.lang === lang;
  const keepCode = Boolean(pack?.includesCode && sameLang);
  const count = picked.size;
  const existingFolder = useMemo(() => folders.find((f) => f.name.toLowerCase() === pack?.name.toLowerCase()), [folders, pack]);

  const run = async () => {
    if (!pack || !count) return;
    setBusy(true); setProblem('');
    let folderId = dest;
    if (dest === '__new') {
      if (existingFolder) folderId = existingFolder.id;
      else { const r = await createFolder(pack.name); if (!r.ok) { setBusy(false); setProblem(r.message); return; } folderId = r.folder.id; }
    }
    let ok = 0; let failed = 0;
    for (const [i, q] of pack.questions.entries()) {
      if (!picked.has(i)) continue;
      const r = await createNote(q.question, keepCode && q.code ? q.code : starterFor(lang), keepCode ? q.stdin ?? '' : '', folderId, Boolean(q.starred));
      if (r.ok) ok++; else failed++;
    }
    setBusy(false);
    setDone(`✓ Added ${ok} question${ok === 1 ? '' : 's'} to your notebook${failed ? ` (${failed} could not be added)` : ''}.`);
    onImported(folderId);
  };

  return (
    <Modal title="📥 Import a question pack" onClose={onClose}>
      {!pack && (<>
        <p className="muted">Pick a <code>.byterush-pack.json</code> file someone shared with you. You'll see the questions before anything is added.</p>
        <input ref={file} type="file" accept=".json,application/json" onChange={(e) => void read(e.target.files?.[0])} />
      </>)}
      {pack && !done && (<>
        <div className="qp-summary"><b>{pack.name}</b> · {pack.questions.length} question{pack.questions.length === 1 ? '' : 's'} · {LANGS[pack.lang].icon} {LANGS[pack.lang].name}{pack.includesCode ? ' · with code' : ''}</div>
        {!sameLang && <div className="keybar inline">ℹ️ This pack was made for {LANGS[pack.lang].name}. The questions will go into your {LANGS[lang].name} notebook{pack.includesCode ? ` without the ${LANGS[pack.lang].name} code` : ''}.</div>}
        <div className="qp-bar"><b>{count}</b> of {pack.questions.length} selected
          <button onClick={() => setPicked(new Set(pack.questions.map((_, i) => i)))}>All</button><button onClick={() => setPicked(new Set())}>None</button></div>
        <div className="qp-list">
          {pack.questions.map((q, i) => (
            <label key={i} className="qp-item"><input type="checkbox" checked={picked.has(i)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
              {q.starred && '★ '}{q.question.split('\n')[0].slice(0, 90)}</label>
          ))}
        </div>
        <label className="qp-label">Add them to
          <select value={dest} onChange={(e) => setDest(e.target.value)}>
            <option value="__new">{existingFolder ? `📁 ${existingFolder.name} (existing folder)` : `📁 New folder “${pack.name}”`}</option>
            {folders.filter((f) => f.id !== existingFolder?.id).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <div className="row"><button className="primary" onClick={() => void run()} disabled={busy || !count}>{busy ? 'Adding…' : `📥 Add ${count} question${count === 1 ? '' : 's'}`}</button>
          <button onClick={() => { setPack(null); setProblem(''); }}>Choose another file</button></div>
      </>)}
      {done && (<><p className="ok">{done}</p><div className="row"><button className="primary" onClick={onClose}>Done</button></div></>)}
      {problem && <p className="err">{problem}</p>}
    </Modal>
  );
}
