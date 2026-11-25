import { useEffect, useMemo, useRef, useState } from 'react';
import { getMyNote, listMyNotes, saveMyNote } from '../services/api';
import type { MyNoteSummary, NoteLink } from '../types/notes';

interface Props {
  link: NoteLink; // what the chosen note gets linked to (this notebook page)
  linked: MyNoteSummary[]; // notes already linked here
  onChanged: () => void; // reload the linked list
  onOpenNote: (id: string) => void; // open one note in Notes
}

const LINK_NAME: Record<NoteLink['kind'], string> = { question: 'question', notebook: 'notebook page' };

// "🔗 Link a note": pick any of your existing notes and tie it to this notebook page, or unlink one.
export default function NoteLinker({ link, linked, onChanged, onOpenNote }: Props) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<MyNoteSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setAll(null); setProblem('');
    void listMyNotes().then(setAll);
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const relink = async (id: string, to: NoteLink | null) => {
    setBusy(id); setProblem('');
    const n = await getMyNote(id);
    if (!n) { setBusy(''); setProblem('That note no longer exists.'); return; }
    const r = await saveMyNote(id, { title: n.title, body: n.body, code: n.code, stdin: n.stdin, tags: n.tags ?? [], pinned: Boolean(n.pinned), link: to });
    setBusy('');
    if (!r.ok) { setProblem(r.message); return; }
    onChanged();
    setAll((cur) => cur?.map((x) => (x.id === id ? { ...x, link: to } : x)) ?? cur);
  };
  const choose = (n: MyNoteSummary) => {
    if (n.link && !(n.link.kind === link.kind && n.link.id === link.id)
      && !window.confirm(`“${n.title}” is linked to the ${LINK_NAME[n.link.kind]} “${n.link.title}”. A note can have one link. Link it to this page instead?`)) return;
    void relink(n.id, link);
  };

  const here = (n: MyNoteSummary) => n.link?.kind === link.kind && n.link.id === link.id;
  const choices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (all ?? []).filter((n) => !here(n) && (!q || `${n.title} ${n.preview} ${n.tags.join(' ')}`.toLowerCase().includes(q)));
  }, [all, query]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="nlink" ref={box}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Link one of your existing notes to this page">🔗 Link a note</button>
      {open && (
        <div className="nlink-pop" role="dialog" aria-label="Link a note to this page">
          {linked.length > 0 && (<>
            <div className="nlink-group">Linked to this page</div>
            {linked.map((n) => (
              <div key={n.id} className="nlink-row here">
                <button className="nlink-name" onClick={() => onOpenNote(n.id)} title="Open this note">📝 {n.title}</button>
                <button className="nlink-act" onClick={() => void relink(n.id, null)} disabled={busy === n.id}>{busy === n.id ? '…' : 'Unlink'}</button>
              </div>
            ))}
          </>)}
          <div className="nlink-group">Your notes</div>
          <input className="nlink-search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes and tags" aria-label="Search notes" />
          <div className="nlink-list">
            {all === null && <p className="muted small">Loading…</p>}
            {all && all.length === 0 && <p className="muted small">You have no notes yet. Use “📝 Take notes” to start one for this page.</p>}
            {all && all.length > 0 && choices.length === 0 && <p className="muted small">{query ? `No notes match “${query}”.` : 'All your notes are already linked here.'}</p>}
            {choices.map((n) => (
              <button key={n.id} className="nlink-row pick" onClick={() => choose(n)} disabled={busy === n.id}>
                <b>{n.title}</b>
                <small className="muted">{n.link ? `🔗 linked to ${n.link.title}` : n.preview || 'No text yet'}</small>
                {n.tags.length > 0 && <span className="notes-tagrow">{n.tags.slice(0, 3).map((t) => <i key={t}>#{t}</i>)}</span>}
              </button>
            ))}
          </div>
          {problem && <div className="bad small">{problem}</div>}
        </div>
      )}
    </div>
  );
}
