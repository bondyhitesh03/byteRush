import { useEffect, useRef, useState } from 'react';
import { gitAction, gitDiff, gitStatus, terminalRun, terminalSupport, type GitStatus, type TermSupport } from '../services/api';
import { getPref, setPref } from '../utils/prefs';

// ⌨ Terminal: one command at a time in the project folder, sandboxed (no network; it can only change this project's files).
function Terminal({ project, onChanged }: { project: string; onChanged: () => void }) {
  const [sup, setSup] = useState<TermSupport | null>(null);
  const histKey = `byterush-term-history-${project}`;
  const [lines, setLines] = useState<{ cmd: string; out: string; code: number | null; note?: string }[]>([]);
  const [cmd, setCmd] = useState('');
  const [busy, setBusy] = useState(false);
  const hist = useRef<string[]>(getPref<string[]>(histKey, []));
  const pos = useRef(-1);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { void terminalSupport().then(setSup); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [lines]);
  const run = async () => {
    const c = cmd.trim(); if (!c || busy) return;
    if (c === 'clear') { setLines([]); setCmd(''); return; }
    hist.current = [...hist.current.filter((x) => x !== c), c].slice(-50); setPref(histKey, hist.current); pos.current = -1;
    setCmd(''); setBusy(true);
    const r = await terminalRun(project, c);
    setBusy(false);
    if (!r.ok) { setLines((l) => [...l, { cmd: c, out: r.message, code: 1 }]); return; }
    setLines((l) => [...l, { cmd: c, out: r.output, code: r.exitCode, note: r.timedOut ? 'stopped after 30 s' : r.truncated ? 'output cut at 64 KB' : undefined }]);
    onChanged(); // the command may have created or changed files
  };
  if (sup && !sup.available) return <p className="muted small tool-pad">{sup.message}</p>;
  return (
    <div className="term">
      <p className="muted small tool-pad">{sup?.message} Each command runs once (no interactive programs); 30-second limit. ↑/↓ for history, <code>clear</code> to clear.</p>
      <div className="term-out" aria-live="polite">
        {lines.map((l, i) => <div key={i}><div className="term-cmd">$ {l.cmd}</div>{l.out && <pre>{l.out}</pre>}{(l.code !== 0 || l.note) && <div className={l.code === 0 ? 'muted small' : 'bad small'}>{l.note ?? `exit code ${l.code}`}</div>}</div>)}
        {busy && <div className="muted pulse small">running…</div>}
        <div ref={end} />
      </div>
      <form className="term-in" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <span className="term-prompt">$</span>
        <input value={cmd} onChange={(e) => setCmd(e.target.value)} disabled={busy || !sup} placeholder="ls, python3 main.py, javac *.java, git log…" aria-label="Terminal command" spellCheck={false} autoComplete="off"
          onKeyDown={(e) => {
            const h = hist.current;
            if (e.key === 'ArrowUp' && h.length) { e.preventDefault(); pos.current = pos.current < 0 ? h.length - 1 : Math.max(0, pos.current - 1); setCmd(h[pos.current]); }
            if (e.key === 'ArrowDown' && pos.current >= 0) { e.preventDefault(); pos.current += 1; if (pos.current >= h.length) { pos.current = -1; setCmd(''); } else setCmd(h[pos.current]); }
          }} />
      </form>
    </div>
  );
}

const STATUS: Record<string, string> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', '?': 'new', U: 'conflict' };
function DiffText({ text }: { text: string }) {
  return <pre className="git-diff">{text ? text.split('\n').map((l, i) => <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l || ' '}</div>) : <span className="muted">No changes.</span>}</pre>;
}

// 🔀 Git: init, status, diff, stage, commit, branches, and push / pull with your own git sign-in.
function Git({ project, onChanged }: { project: string; onChanged: () => void }) {
  const [st, setSt] = useState<GitStatus | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const [diff, setDiff] = useState<{ path: string; staged: boolean; text: string } | null>(null);
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  const [remote, setRemote] = useState('');
  const load = async () => { const r = await gitStatus(project); if ('ok' in r && r.ok === false) setErr(r.message); else setSt(r as GitStatus); };
  useEffect(() => { void load(); }, [project]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (label: string, action: Parameters<typeof gitAction>[1], body: Record<string, unknown> = {}, reload = false) => {
    setBusy(label); setErr(''); setInfo('');
    const r = await gitAction(project, action, body);
    setBusy('');
    if (!r.ok) { if (r.code === 'identity') setWho({ name: '', email: '' }); setErr(r.message); return false; }
    if (typeof r.data.output === 'string' && r.data.output) setInfo(r.data.output as string);
    await load(); if (reload) onChanged();
    return true;
  };
  if (!st) return <p className="muted small tool-pad">{err || 'Loading…'}</p>;
  if (!st.available) return <p className="muted small tool-pad">{st.message}</p>;
  if (!st.repo) return <div className="tool-pad"><p className="muted small">This project is not a Git repository yet. Git keeps a history of commits you can go back to, and lets you push the project to GitHub.</p><button className="primary" onClick={() => void act('init', 'init')} disabled={!!busy}>Initialise Git</button>{err && <div className="err small">{err}</div>}</div>;
  const staged = (st.files ?? []).filter((f) => f.index !== ' ' && f.index !== '?');
  const changed = (st.files ?? []).filter((f) => f.worktree !== ' ');
  const showDiff = async (path: string, isStaged: boolean) => setDiff({ path, staged: isStaged, text: await gitDiff(project, path, isStaged) });
  const commit = async () => {
    const body: Record<string, unknown> = { message: msg, all: staged.length === 0 };
    if (who) { body.authorName = who.name; body.authorEmail = who.email; }
    if (await act('commit', 'commit', body)) { setMsg(''); setWho(null); setDiff(null); }
  };
  return (
    <div className="git tool-pad">
      <div className="git-bar">
        <label className="small">Branch <select value={st.branch} onChange={(e) => void act('switch', 'branch', { name: e.target.value }, true)} disabled={!!busy}>{(st.branches?.length ? st.branches : [st.branch ?? 'main']).map((b) => <option key={b}>{b}</option>)}</select></label>
        <button onClick={() => { const n = window.prompt('New branch name:'); if (n) void act('branch', 'branch', { name: n.trim(), create: true }, true); }} disabled={!!busy}>＋ Branch</button>
        <span className="muted small">{st.remote ? <>origin: <code>{st.remote}</code>{st.ahead ? ` · ${st.ahead} to push` : ''}{st.behind ? ` · ${st.behind} to pull` : ''}</> : 'No remote yet'}</span>
        {st.remote && <><button onClick={() => void act('pull', 'pull', {}, true)} disabled={!!busy}>{busy === 'pull' ? 'Pulling…' : '⬇ Pull'}</button><button onClick={() => void act('push', 'push')} disabled={!!busy}>{busy === 'push' ? 'Pushing…' : '⬆ Push'}</button></>}
        <button onClick={() => void load()} title="Refresh">↻</button>
      </div>
      {!st.remote && <form className="git-remote" onSubmit={(e) => { e.preventDefault(); void act('remote', 'remote', { url: remote }).then((ok) => ok && setRemote('')); }}>
        <input value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="GitHub repository address (https://github.com/you/repo.git or git@github.com:you/repo.git)" aria-label="Remote repository address" /><button disabled={!remote.trim() || !!busy}>Connect</button></form>}
      <div className="git-cols">
        <div>
          <div className="label">CHANGES ({changed.length}) {changed.length > 0 && <button className="linkbtn" onClick={() => void act('stage', 'stage', { paths: [] })}>stage all</button>}</div>
          {changed.map((f) => <div key={`w${f.path}`} className="git-file"><button className="linkbtn" onClick={() => void showDiff(f.path, false)}>{f.path}</button><small className="muted">{STATUS[f.worktree] ?? f.worktree}</small>
            <button onClick={() => void act('stage', 'stage', { paths: [f.path] })} title="Stage">＋</button>
            {f.worktree !== '?' && <button onClick={() => { if (window.confirm(`Discard your changes to ${f.path}? This cannot be undone (🕘 History may still have them).`)) void act('discard', 'discard', { paths: [f.path] }, true); }} title="Discard changes">↺</button>}</div>)}
          <div className="label" style={{ marginTop: 8 }}>STAGED ({staged.length})</div>
          {staged.map((f) => <div key={`s${f.path}`} className="git-file"><button className="linkbtn" onClick={() => void showDiff(f.path, true)}>{f.path}</button><small className="muted">{STATUS[f.index] ?? f.index}</small><button onClick={() => void act('unstage', 'unstage', { paths: [f.path] })} title="Unstage">－</button></div>)}
          {!changed.length && !staged.length && <p className="muted small">Nothing to commit. Edits you save show up here.</p>}
          <textarea rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={staged.length ? 'Commit message (what did you change?)' : 'Commit message (commits every change)'} aria-label="Commit message" />
          {who && <div className="git-who"><p className="small">Git needs a name and email for your commits (saved for this project only):</p><input value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} placeholder="Your name" aria-label="Your name" /><input value={who.email} onChange={(e) => setWho({ ...who, email: e.target.value })} placeholder="you@example.com" aria-label="Your email" /></div>}
          <button className="primary" onClick={() => void commit()} disabled={!!busy || !msg.trim() || (!changed.length && !staged.length)}>{busy === 'commit' ? 'Committing…' : '✓ Commit'}</button>
          {err && <div className="err small">{err}</div>}{info && <div className="okbox small">{info}</div>}
        </div>
        <div>
          {diff ? <><div className="label">{diff.path}{diff.staged ? ' (staged)' : ''} <button className="linkbtn" onClick={() => setDiff(null)}>close</button></div><DiffText text={diff.text} /></>
            : <><div className="label">RECENT COMMITS</div>{st.log?.length ? st.log.map((c) => <div key={c.hash} className="git-commit"><code>{c.hash}</code> {c.message} <small className="muted">· {c.author}, {c.when}</small></div>) : <p className="muted small">No commits yet.</p>}</>}
        </div>
      </div>
    </div>
  );
}

// The panel under the editor when a project is open.
export default function ProjectTools({ project, tab, onTab, onClose, onChanged }: { project: string; tab: 'terminal' | 'git'; onTab: (t: 'terminal' | 'git') => void; onClose: () => void; onChanged: () => void }) {
  return (
    <div className="ptools">
      <div className="ptools-head">
        <button className={`tab ${tab === 'terminal' ? 'on' : ''}`} onClick={() => onTab('terminal')}>⌨ Terminal</button>
        <button className={`tab ${tab === 'git' ? 'on' : ''}`} onClick={() => onTab('git')}>🔀 Git</button>
        <button className="iconbtn ptools-x" onClick={onClose} aria-label="Close the panel">✕</button>
      </div>
      <div className="ptools-body">{tab === 'terminal' ? <Terminal key={project} project={project} onChanged={onChanged} /> : <Git key={project} project={project} onChanged={onChanged} />}</div>
    </div>
  );
}
