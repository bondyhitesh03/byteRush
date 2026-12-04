import { useEffect, useMemo, useRef, useState } from 'react';
import { gitAction, gitDiff, gitStatus, terminalRun, terminalSupport, type GitFile, type GitStatus, type TermSupport } from '../services/api';
import Modal from './Modal';
import { impactOf, indexModel, useIntelModel } from '../utils/intel';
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

// Plain-language names for git's one-letter file states.
const KIND: Record<string, { label: string; cls: string }> = {
  '?': { label: 'New', cls: 'new' }, A: { label: 'New', cls: 'new' }, M: { label: 'Edited', cls: 'edit' },
  D: { label: 'Deleted', cls: 'del' }, R: { label: 'Renamed', cls: 'edit' }, U: { label: 'Conflict', cls: 'del' },
};
const kindOf = (f: GitFile) => KIND[f.worktree !== ' ' ? f.worktree : f.index] ?? { label: 'Changed', cls: 'edit' };
const isPicked = (f: GitFile) => f.index !== ' ' && f.index !== '?';
// git@github.com:you/repo.git or https://github.com/you/repo.git → https://github.com/you/repo (for an "open on GitHub" link)
const webUrl = (remote: string) => remote.replace(/^git@([^:]+):/, 'https://$1/').replace(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\//, 'https://$1/').replace(/\.git$/, '');
const repoName = (remote: string) => webUrl(remote).replace(/^https?:\/\/[^/]+\//, '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A diff without git's header lines: just the changed lines, each block headed "around line N".
function DiffText({ text }: { text: string }) {
  const rows: { cls: string; text: string }[] = [];
  let inBody = false;
  for (const l of text.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { inBody = true; rows.push({ cls: 'hunk', text: `··· around line ${h[1]} ···` }); continue; }
    if (!inBody || l.startsWith('\\')) continue; // headers (diff --git, index, ---/+++) and "\ No newline at end of file"
    rows.push({ cls: l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '', text: l || ' ' });
  }
  if (rows.length && !rows[rows.length - 1].text.trim()) rows.pop();
  return <pre className="git-diff">{rows.length ? rows.map((r, i) => <div key={i} className={r.cls}>{r.text}</div>) : <span className="muted">No line changes to show (the file may be empty or binary).</span>}</pre>;
}

// The words git uses, said plainly. Opened from "How does this work?".
function GitGuide() {
  return (
    <div className="git-guide">
      <p>Git keeps a <b>history of your project</b>. Every time you reach a good point, you save a <b>snapshot</b>. You can look back at any snapshot later, and you can upload them to GitHub to keep a copy online.</p>
      <ol>
        <li><b>Review changes.</b> Files you edited since the last snapshot are listed. Click one to see exactly what changed: green lines were added, red lines were removed.</li>
        <li><b>Save a snapshot.</b> Write a short note about what you changed and save. Git calls this a <i>commit</i>.</li>
        <li><b>Upload to GitHub</b> (optional). Sends your snapshots to a repository on GitHub. Git calls this a <i>push</i>; downloading new snapshots from GitHub is a <i>pull</i>.</li>
      </ol>
      <dl>
        <dt>Repository</dt><dd>A project folder that git is tracking.</dd>
        <dt>Commit</dt><dd>A snapshot: your files at one moment, with a note.</dd>
        <dt>Staging</dt><dd>Choosing which files go into the next snapshot (the tick boxes).</dd>
        <dt>Branch</dt><dd>A separate line of snapshots, for trying something without touching the main version.</dd>
        <dt>Remote / origin</dt><dd>The copy of the repository on GitHub.</dd>
        <dt>Push / Pull</dt><dd>Upload your snapshots / download new ones.</dd>
      </dl>
    </div>
  );
}

// 🔀 Git, as three plain steps: review what changed, save a snapshot (commit), upload to GitHub (push).
type GitStep = 'review' | 'save' | 'upload' | 'history';
function Git({ project, onChanged, onOpen }: { project: string; onChanged: () => void; onOpen?: (file: string, line?: number) => void }) {
  const [st, setSt] = useState<GitStatus | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const [diff, setDiff] = useState<{ path: string; text: string } | null>(null);
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  const [remote, setRemote] = useState('');
  const [guide, setGuide] = useState(false);
  const [step, setStep] = useState<GitStep | null>(null); // null: pick the step that fits the project's state
  const load = async () => { const r = await gitStatus(project); if ('ok' in r && r.ok === false) setErr(r.message); else setSt(r as GitStatus); };
  useEffect(() => { void load(); }, [project]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (label: string, action: Parameters<typeof gitAction>[1], body: Record<string, unknown> = {}, reload = false, done = '') => {
    setBusy(label); setErr(''); setInfo('');
    const r = await gitAction(project, action, body);
    setBusy('');
    if (!r.ok) { if (r.code === 'identity') setWho({ name: '', email: '' }); setErr(r.message); return false; }
    setInfo(done || (typeof r.data.output === 'string' ? r.data.output : ''));
    await load(); if (reload) onChanged();
    return true;
  };
  const guideModal = guide && <Modal title="How Git works in ByteRush" onClose={() => setGuide(false)}><GitGuide /></Modal>;
  const helpBtn = <button className="linkbtn small" onClick={() => setGuide(true)}>How does Git work?</button>;
  if (!st) return <p className="muted small tool-pad">{err || 'Loading…'}</p>;
  if (!st.available) return <p className="muted small tool-pad">{st.message}</p>;
  if (!st.repo) return (
    <div className="tool-pad git-start">
      <h4>Keep a history of this project</h4>
      <p className="muted small">Git saves <b>snapshots</b> of your files as you work, so you can always see what changed and go back. You can also upload the project to GitHub.</p>
      <ul className="git-start-list small">
        <li>📸 Save a snapshot whenever your code works</li>
        <li>🔍 See exactly which lines changed since then</li>
        <li>☁️ Optionally keep a copy on GitHub</li>
      </ul>
      <div className="git-row"><button className="primary" onClick={() => void act('init', 'init', {}, false, 'Git is on. Check your files below, then save your first snapshot.').then((ok) => ok && setStep('review'))} disabled={!!busy}>{busy ? 'Turning on…' : 'Turn on Git for this project'}</button>{helpBtn}</div>
      {err && <div className="err small">{err}</div>}{guideModal}
    </div>
  );

  const files = st.files ?? [];
  const picked = files.filter(isPicked);
  const toSave = picked.length ? picked.length : files.length;
  const ahead = st.ahead ?? 0; const behind = st.behind ?? 0;
  const showDiff = async (f: GitFile) => {
    // Show the full change since the last snapshot: unpicked edits first, else what is already picked.
    const text = (f.worktree !== ' ' ? await gitDiff(project, f.path, false) : '') || await gitDiff(project, f.path, true);
    setDiff({ path: f.path, text });
  };
  const toggle = (f: GitFile) => (isPicked(f) && f.worktree === ' ' ? act('pick', 'unstage', { paths: [f.path] }) : act('pick', 'stage', { paths: [f.path] }));
  const commit = async () => {
    const body: Record<string, unknown> = { message: msg, all: picked.length === 0 };
    if (who) { body.authorName = who.name; body.authorEmail = who.email; }
    if (await act('commit', 'commit', body, false, `📸 Snapshot saved: “${msg.trim()}”.${st.remote ? ' Upload it to GitHub whenever you like.' : ''}`)) { setMsg(''); setWho(null); setDiff(null); setStep(st.remote ? 'upload' : 'history'); }
  };
  const snapshots = st.log?.length ?? 0;
  const neverUploaded = !!st.remote && !st.upstream && snapshots > 0; // git has no ahead/behind counts until the first upload
  const toUpload = neverUploaded || ahead > 0;
  const cur: GitStep = step ?? (files.length ? 'review' : toUpload || behind ? 'upload' : 'history');
  const steps: { id: GitStep; num: string; label: string; note: string; done: boolean }[] = [
    { id: 'review', num: '1', label: 'Review', note: files.length ? plural(files.length, 'file') : 'nothing new', done: !files.length },
    { id: 'save', num: '2', label: 'Save', note: files.length ? (msg.trim() ? 'ready' : 'add a note') : 'all saved', done: !files.length && snapshots > 0 },
    { id: 'upload', num: '3', label: 'Upload', note: !st.remote ? 'optional' : neverUploaded ? 'not uploaded' : ahead ? `${ahead} to upload` : behind ? `${behind} to download` : snapshots ? 'up to date' : 'connected', done: !!st.remote && !toUpload && !behind && snapshots > 0 },
  ];
  const go = (to: GitStep) => { setStep(to); setInfo(''); setErr(''); };
  const next = (to: GitStep, label: string) => <button className="git-next" onClick={() => go(to)}>{label} →</button>;

  return (
    <div className="git">
      <div className="git-top">
        <div className="git-nav" role="navigation" aria-label="Git steps">
          {steps.map((s, i) => <span key={s.id} className="git-nav-item">
            {i > 0 && <span className="git-nav-line" aria-hidden />}
            <button className={`${cur === s.id ? 'on' : ''} ${s.done ? 'done' : ''}`} onClick={() => go(s.id)} aria-current={cur === s.id ? 'step' : undefined}>
              <span className="git-num">{s.done ? '✓' : s.num}</span><span className="git-nav-text"><b>{s.label}</b><small>{s.note}</small></span>
            </button>
          </span>)}
          <button className={`git-nav-hist ${cur === 'history' ? 'on' : ''}`} onClick={() => go('history')} aria-current={cur === 'history' ? 'step' : undefined}>
            <span className="git-num">🕑</span><span className="git-nav-text"><b>Snapshots</b><small>{snapshots ? `${snapshots}${snapshots >= 15 ? '+' : ''} saved` : 'none yet'}</small></span>
          </button>
        </div>
        <span className="git-top-end">
          <span className="git-pill" title="The branch you are working on (see Snapshots → Branches)">🌿 {st.branch || 'main'}</span>
          <button className="git-help" onClick={() => setGuide(true)} title="What snapshots, commits, push and pull mean">? Help</button>
          <button className="iconbtn" onClick={() => { setInfo(''); setErr(''); void load(); }} title="Refresh" aria-label="Refresh">↻</button>
        </span>
      </div>

      <div className="git-body">
        {(err || info) && <div className={err ? 'err small' : 'okbox small'} role="status">{err || info}</div>}

        {cur === 'review' && <section className="git-pane">
          <div className="git-head"><h4>Step 1 · Review what changed</h4>
            <p className="muted small">{files.length ? <>These files changed since your {snapshots ? 'last snapshot' : 'project started'}. Click a name to see the exact lines. Tick files to save only those; leave all unticked to save everything.</> : 'Every change is already saved in a snapshot.'}</p></div>
          {files.length ? <ul className="git-files">
            {files.map((f) => { const k = kindOf(f); const on = isPicked(f); return (
              <li key={f.path} className="git-file">
                <input type="checkbox" checked={on} onChange={() => void toggle(f)} disabled={!!busy} aria-label={`Include ${f.path} in the snapshot`} title={on && f.worktree !== ' ' ? 'Included, with newer edits not included yet: tick to include those too' : 'Include in the snapshot'} />
                <button className="linkbtn" onClick={() => void showDiff(f)} title="See what changed">{f.path}</button>
                <span className={`git-kind ${k.cls}`}>{k.label}</span>
                {f.worktree !== '?' && f.index !== 'A' && <button className="git-undo" onClick={() => { if (window.confirm(`Undo your changes to ${f.path} and go back to the last snapshot? This cannot be undone (🕘 History may still have them).`)) void act('discard', 'discard', { paths: [f.path] }, true, `Changes to ${f.path} undone.`); }} title="Throw away the changes since the last snapshot" disabled={!!busy}>↺ Undo</button>}
              </li>); })}
          </ul> : <p className="git-empty small">✓ Nothing new. Edit and save a file and it shows up here.</p>}
          {files.length > 0 && <GitImpact project={project} paths={files.map((f) => f.path)} onOpen={onOpen} />}
          {files.length > 0 && <div className="git-foot"><span className="muted small">{picked.length ? `${plural(picked.length, 'file')} ticked` : files.length === 1 ? 'This file will be saved' : `All ${files.length} files will be saved`}</span>{next('save', 'Next: save a snapshot')}</div>}
        </section>}

        {cur === 'save' && <section className="git-pane">
          <div className="git-head"><h4>Step 2 · Save a snapshot</h4>
            <p className="muted small">A snapshot (git calls it a <i>commit</i>) is a save point you can always look back at. Write a short note so future-you knows what it was.</p></div>
          {files.length ? <>
            <div className="git-save">
              <textarea rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="What did you change? e.g. Add a function to sort the list" aria-label="What did you change?" autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && msg.trim() && !busy) void commit(); }} />
              {who && <div className="git-who"><p className="small">First time only: git puts your name and email on each snapshot (saved for this project).</p><div className="git-row"><input value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} placeholder="Your name" aria-label="Your name" /><input value={who.email} onChange={(e) => setWho({ ...who, email: e.target.value })} placeholder="you@example.com" aria-label="Your email" /></div></div>}
            </div>
            <div className="git-foot"><button className="linkbtn small" onClick={() => setStep('review')}>← {picked.length ? `${plural(picked.length, 'file')} ticked` : files.length === 1 ? '1 file' : `all ${files.length} files`}</button>
              <button className="primary" onClick={() => void commit()} disabled={!!busy || !msg.trim()}>{busy === 'commit' ? 'Saving…' : `📸 Save snapshot (${plural(toSave, 'file')})`}</button></div>
          </> : <><p className="git-empty small">✓ Nothing to save: every change is already in a snapshot.</p><div className="git-foot"><span />{next(st.remote ? 'upload' : 'history', st.remote ? 'Next: upload to GitHub' : 'See your snapshots')}</div></>}
        </section>}

        {cur === 'upload' && <section className="git-pane">
          <div className="git-head"><h4>Step 3 · Upload to GitHub <small className="muted">optional</small></h4>
            <p className="muted small">Keeps a copy of your snapshots online, so it's safe and you can share it. Git calls uploading <i>push</i> and downloading <i>pull</i>.</p></div>
          {st.remote ? <>
            <div className="git-card">
              <div>Connected to <a href={webUrl(st.remote)} target="_blank" rel="noreferrer">{repoName(st.remote)} ↗</a></div>
              <div className="small muted">{!snapshots ? 'Save a snapshot first, then upload it.' : neverUploaded ? 'Your snapshots are not on GitHub yet: press Upload to send them.' : ahead ? `${plural(ahead, 'snapshot')} on this computer not on GitHub yet.` : '✓ GitHub has all your snapshots.'}{behind ? ` GitHub has ${plural(behind, 'newer snapshot')}: download them first.` : ''}</div>
              <div className="git-row">
                <button className={toUpload && !behind ? 'primary' : ''} onClick={() => void act('push', 'push', {}, false, 'Uploaded to GitHub.')} disabled={!!busy || !snapshots}>{busy === 'push' ? 'Uploading…' : '⬆ Upload my snapshots'}</button>
                <button className={behind ? 'primary' : ''} onClick={() => void act('pull', 'pull', {}, true, 'Downloaded the latest from GitHub.')} disabled={!!busy}>{busy === 'pull' ? 'Downloading…' : '⬇ Download from GitHub'}</button>
              </div>
            </div>
            <p className="muted small">Signing in uses the git setup on your computer (an SSH key or GitHub CLI). ByteRush never asks for your password.</p>
          </> : <>
            <ol className="git-setup">
              <li><span className="git-num">a</span><div><a href="https://github.com/new" target="_blank" rel="noreferrer">Create an empty repository on GitHub ↗</a><div className="muted small">Give it a name and leave “Add a README” unticked.</div></div></li>
              <li><span className="git-num">b</span><div>Copy the address GitHub shows and paste it here:
                <form className="git-remote" onSubmit={(e) => { e.preventDefault(); void act('remote', 'remote', { url: remote }, false, 'Connected to GitHub. Now press ⬆ Upload my snapshots.').then((ok) => ok && setRemote('')); }}>
                  <input value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="https://github.com/you/project.git" aria-label="GitHub repository address" spellCheck={false} /><button disabled={!remote.trim() || !!busy}>Connect</button>
                </form></div></li>
              <li><span className="git-num">c</span><div>Make sure git can sign in to GitHub on this computer<div className="muted small">Easiest: install GitHub CLI and run <code>gh auth login</code> once in a terminal. An SSH key added to GitHub works too.</div></div></li>
            </ol>
          </>}
        </section>}

        {cur === 'history' && <section className="git-pane">
          <div className="git-head"><h4>Your snapshots</h4><p className="muted small">Newest first. Each one is a save point of the whole project.</p></div>
          {snapshots ? <ul className="git-log">{st.log!.map((c, i) => <li key={c.hash}><span className="git-dot" aria-hidden /><span className="git-log-msg">{c.message}{i === 0 && <span className="git-kind new">latest</span>}</span><small className="muted">{c.when} · {c.author} · <code title="Snapshot id">{c.hash}</code></small></li>)}</ul>
            : <p className="git-empty small">No snapshots yet. {files.length ? <button className="linkbtn" onClick={() => setStep('review')}>Start with step 1</button> : 'Save your first one in step 2.'}</p>}
          <details className="git-branches">
            <summary>🌿 Branches <small className="muted">(advanced)</small></summary>
            <p className="muted small">A branch is a separate line of snapshots: try an idea on a new branch, and switch back to <b>main</b> if it doesn't work out. Save or undo your changes before switching.</p>
            <div className="git-row">
              <label className="small">Working on <select value={st.branch} onChange={(e) => void act('switch', 'branch', { name: e.target.value }, true, `Switched to ${e.target.value}.`)} disabled={!!busy}>{(st.branches?.length ? st.branches : [st.branch ?? 'main']).map((b) => <option key={b}>{b}</option>)}</select></label>
              <button onClick={() => { const n = window.prompt('Name for the new branch (e.g. try-new-layout):'); if (n?.trim()) void act('branch', 'branch', { name: n.trim(), create: true }, true, `Created ${n.trim()} and switched to it.`); }} disabled={!!busy}>＋ New branch</button>
            </div>
          </details>
        </section>}
      </div>

      {diff && <Modal title={<>What changed in <code>{diff.path}</code></>} onClose={() => setDiff(null)} wide>
        <p className="muted small"><span className="git-key add">Green</span> lines were added and <span className="git-key del">red</span> lines were removed since your last snapshot.</p>
        <DiffText text={diff.text} />
      </Modal>}
      {guideModal}
    </div>
  );
}

// Project Intelligence inside Git: what the changed files could affect, from the latest analysis.
function GitImpact({ project, paths, onOpen }: { project: string; paths: string[]; onOpen?: (file: string, line?: number) => void }) {
  const model = useIntelModel(project);
  const [open, setOpen] = useState(false);
  const res = useMemo(() => {
    if (!model) return null;
    const ix = indexModel(model);
    const changed = new Set(paths);
    const confirmed = new Map<string, string>(); const possible = new Map<string, string>(); const tests = new Set<string>();
    for (const p of paths) {
      if (!ix.files.has(p)) continue;
      const im = impactOf(model, ix, { file: p });
      for (const i of im.confirmed) if (!changed.has(i.file)) confirmed.set(i.file, `${i.reason} · from ${p}`);
      for (const i of im.possible) if (!changed.has(i.file) && !confirmed.has(i.file)) possible.set(i.file, i.reason);
      for (const t of im.tests) tests.add(t.file);
    }
    return { confirmed: [...confirmed], possible: [...possible], tests: [...tests] };
  }, [model, paths.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!res) return <p className="muted small git-impact-hint">🧠 Open <b>Project Intelligence</b> once to see which other files these changes could affect.</p>;
  const n = res.confirmed.length + res.possible.length;
  return (
    <div className="git-impact">
      <button className="linkbtn small" onClick={() => setOpen(!open)} aria-expanded={open}>🧠 {n ? `These changes could affect ${n} other file${n === 1 ? '' : 's'}` : 'No other file depends on these changes'}{res.tests.length ? ` · ${res.tests.length} test${res.tests.length === 1 ? '' : 's'} to run` : ''} {n || res.tests.length ? (open ? '▴' : '▾') : ''}</button>
      {open && <ul className="small">
        {res.confirmed.map(([f, why]) => <li key={f}><button className="linkbtn" onClick={() => onOpen?.(f)}>{f}</button> <span className="muted">uses it ({why})</span></li>)}
        {res.possible.map(([f, why]) => <li key={f}><button className="linkbtn" onClick={() => onOpen?.(f)}>{f}</button> <span className="muted">possibly: {why}</span></li>)}
        {res.tests.map((f) => <li key={f}>🧪 <button className="linkbtn" onClick={() => onOpen?.(f)}>{f}</button></li>)}
      </ul>}
    </div>
  );
}

// The panel under the editor when a project is open.
export default function ProjectTools({ project, tab, onTab, onClose, onChanged, onOpen }: { project: string; tab: 'terminal' | 'git'; onTab: (t: 'terminal' | 'git') => void; onClose: () => void; onChanged: () => void; onOpen?: (file: string, line?: number) => void }) {
  return (
    <div className="ptools">
      <div className="ptools-head">
        <button className={`tab ${tab === 'terminal' ? 'on' : ''}`} onClick={() => onTab('terminal')}>⌨ Terminal</button>
        <button className={`tab ${tab === 'git' ? 'on' : ''}`} onClick={() => onTab('git')}>🔀 Git</button>
        <button className="iconbtn ptools-x" onClick={onClose} aria-label="Close the panel">✕</button>
      </div>
      <div className="ptools-body">{tab === 'terminal' ? <Terminal key={project} project={project} onChanged={onChanged} /> : <Git key={project} project={project} onChanged={onChanged} onOpen={onOpen} />}</div>
    </div>
  );
}
