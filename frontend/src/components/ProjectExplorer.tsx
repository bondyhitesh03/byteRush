import { useMemo, useRef, useState } from 'react';
import type { Workspace } from '../hooks/useWorkspace';
import { starterFiles } from '../hooks/useWorkspace';
import { searchProject, type SearchMatch } from '../services/api';
import { makeZip, readZip } from '../utils/zip';
import { downloadViaLink } from '../utils/download';
import { LANGS, type QLang } from '../utils/languages';

interface Node { name: string; path: string; folder: boolean; children: Node[] }
function buildTree(files: string[], folders: string[]): Node[] {
  const root: Node = { name: '', path: '', folder: true, children: [] };
  const ensure = (path: string): Node => {
    if (!path) return root;
    const parts = path.split('/'); let cur = root; let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      let n = cur.children.find((c) => c.name === part && c.folder);
      if (!n) { n = { name: part, path: acc, folder: true, children: [] }; cur.children.push(n); }
      cur = n;
    }
    return cur;
  };
  folders.forEach(ensure);
  for (const f of files) { const parts = f.split('/'); ensure(parts.slice(0, -1).join('/')).children.push({ name: parts[parts.length - 1], path: f, folder: false, children: [] }); }
  const sort = (n: Node) => { n.children.sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1)); n.children.forEach(sort); };
  sort(root);
  return root.children;
}
const ICON: [RegExp, string][] = [[/\.java$/, '☕'], [/\.py$/, '🐍'], [/\.(c|h)$/, '🔵'], [/\.(cpp|cc|cxx|hpp)$/, '🟣'], [/\.js$/, '🟨'], [/\.(md|txt)$/, '📝'], [/\.json$/, '🧾']];
const iconFor = (name: string) => ICON.find(([re]) => re.test(name))?.[1] ?? '📄';
const SKIP = /(^|\/)(__MACOSX|\.git|node_modules|\.DS_Store|__pycache__)(\/|$)/;

// Strips a single top folder that wraps everything (e.g. "my-project-main/"), skips junk and binary files.
export async function zipToFiles(buf: ArrayBuffer): Promise<{ path: string; content: string }[]> {
  const entries = (await readZip(buf)).filter((e) => !SKIP.test(e.name));
  const td = new TextDecoder('utf-8', { fatal: true });
  const files: { path: string; content: string }[] = [];
  for (const e of entries) { try { const t = td.decode(e.data); if (!t.includes('\u0000')) files.push({ path: e.name, content: t }); } catch { /* binary: skip */ } }
  const tops = new Set(files.map((f) => f.path.split('/')[0]));
  if (tops.size === 1 && files.every((f) => f.path.includes('/'))) for (const f of files) f.path = f.path.split('/').slice(1).join('/');
  return files.filter((f) => f.path);
}
const guessMain = (lang: QLang, paths: string[]) => {
  const want = { java: /(^|\/)Main\.java$/, python: /(^|\/)main\.py$/, c: /(^|\/)main\.c$/, cpp: /(^|\/)main\.(cpp|cc)$/, js: /(^|\/)(main|index)\.js$/ }[lang];
  const ext = { java: /\.java$/, python: /\.py$/, c: /\.c$/, cpp: /\.(cpp|cc|cxx)$/, js: /\.js$/ }[lang];
  return paths.find((p) => want.test(p)) ?? paths.find((p) => ext.test(p)) ?? paths[0] ?? '';
};

// 📁 Files: pick or create a project, then a file tree with new / rename / move / delete, ZIP import and export, and search.
export default function ProjectExplorer({ ws, lang, playgroundCode, onReveal, onTool, onCollapse, intelHint }: { ws: Workspace; lang: QLang; playgroundCode: string; onReveal: (path: string, line: number, column: number) => void; onTool?: (t: 'terminal' | 'git' | 'intel') => void; onCollapse?: () => void; intelHint?: string }) {
  const p = ws.project;
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [searchOn, setSearchOn] = useState(false);
  const [q, setQ] = useState('');
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [matches, setMatches] = useState<SearchMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const zipIn = useRef<HTMLInputElement>(null);
  const addIn = useRef<HTMLInputElement>(null);
  const tree = useMemo(() => (p ? buildTree(Object.keys(p.files), p.folders) : []), [p]);
  const dirty = new Set(ws.dirty);
  const ext = LANGS[lang].file.split('.').pop();

  const ask = (msg: string, def = '') => { const v = window.prompt(msg, def); return v === null ? null : v.trim(); };
  const newProject = async () => {
    const name = ask('Name of the new project (letters, digits, spaces, . _ - ( )):', `My ${LANGS[lang].name} project`);
    if (!name) return;
    const { files, main } = starterFiles(lang, playgroundCode);
    await ws.newProject(name, files, main);
  };
  const newFile = async (dir = '') => { const n = ask(`New file name${dir ? ` in ${dir}/` : ''} (you can use folders, e.g. utils/Helper.${ext}):`, `${dir ? dir + '/' : ''}`); if (n && !n.endsWith('/')) await ws.createFile(n); };
  const newFolder = async (dir = '') => { const n = ask('New folder name:', dir ? `${dir}/` : ''); if (n) await ws.createFolder(n.replace(/\/$/, '')); };
  const rename = async (path: string) => { const n = ask('Rename or move to (use / for folders):', path); if (n && n !== path) await ws.movePath(path, n.replace(/\/$/, '')); };
  const remove = async (path: string, folder: boolean) => { if (window.confirm(`Delete ${folder ? 'the folder' : ''} "${path}"${folder ? ' and everything in it' : ''}? This cannot be undone.`)) await ws.removePath(path); };

  const importZip = async (f: File) => {
    try {
      const files = await zipToFiles(await f.arrayBuffer());
      if (!files.length) { ws.setError('That .zip has no text files to import.'); return; }
      const name = ask('Import as a new project named:', f.name.replace(/\.zip$/i, '').replace(/[^\w .()+-]/g, '-').slice(0, 60));
      if (!name) return;
      await ws.newProject(name, files, guessMain(lang, files.map((x) => x.path)));
    } catch (e) { ws.setError(e instanceof Error ? e.message : 'Could not read that .zip file.'); }
  };
  const addFiles = async (list: FileList) => {
    const files: { path: string; content: string }[] = [];
    for (const f of Array.from(list).slice(0, 50)) { if (f.size > 300_000) continue; const t = await f.text(); if (!t.includes('\u0000')) files.push({ path: f.name, content: t }); }
    if (files.length) await ws.importInto(files);
  };
  const exportZip = () => {
    if (!p) return;
    const files = Object.entries(p.files).filter(([, f]) => !f.binary).map(([name, f]) => ({ name: `${p.name}/${name}`, content: f.content }));
    downloadViaLink(`${p.name}.zip`, makeZip(files), 'application/zip');
  };
  const runSearch = async () => {
    if (!p || !q.trim()) return;
    setSearching(true); await ws.saveAll();
    const r = await searchProject(p.name, q, regex, matchCase);
    setSearching(false);
    if (r.ok) setMatches(r.matches); else ws.setError(r.message);
  };

  const row = (n: Node, depth: number) => {
    const isOpen = !closed[n.path];
    const isActive = !n.folder && p?.active === n.path;
    return (
      <div key={n.path}>
        <div className={`px-row ${isActive ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}>
          <button className="px-name" title={n.path} onClick={() => (n.folder ? setClosed((c) => ({ ...c, [n.path]: isOpen })) : ws.openFile(n.path))}
            aria-expanded={n.folder ? isOpen : undefined}>
            <span aria-hidden="true">{n.folder ? (isOpen ? '📂' : '📁') : iconFor(n.name)}</span> {n.name}
            {!n.folder && p?.main === n.path && <span className="px-main" title="Main file: Run starts here">▶</span>}
            {!n.folder && dirty.has(n.path) && <span className="px-dot" title="Unsaved changes">●</span>}
          </button>
          <span className="px-acts">
            {n.folder && <button title="New file here" aria-label={`New file in ${n.path}`} onClick={() => void newFile(n.path)}>＋</button>}
            {!n.folder && p?.main !== n.path && <button title="Make this the main file (Run starts here)" aria-label={`Make ${n.path} the main file`} onClick={() => void ws.setMain(n.path)}>▶</button>}
            <button title="Rename or move" aria-label={`Rename ${n.path}`} onClick={() => void rename(n.path)}>✎</button>
            <button title="Delete" aria-label={`Delete ${n.path}`} onClick={() => void remove(n.path, n.folder)}>🗑</button>
          </span>
        </div>
        {n.folder && isOpen && n.children.map((c) => row(c, depth + 1))}
      </div>
    );
  };

  return (
    <aside className="px" aria-label="Project files">
      <div className="px-head">
        {onCollapse && <button className="px-collapse" onClick={onCollapse} title="Hide project files" aria-label="Hide project files" aria-expanded={true}>‹</button>}
        <select aria-label="Project" value={p?.name ?? ''} onChange={(e) => { const v = e.target.value; if (v === '__new') void newProject(); else if (v === '') ws.close(); else void (async () => { await ws.saveAll(); await ws.open(v); })(); }}>
          <option value="">Single file (Playground)</option>
          {ws.projects.map((x) => <option key={x.name} value={x.name}>📦 {x.name}</option>)}
          {p && !ws.projects.some((x) => x.name === p.name) && <option value={p.name}>📦 {p.name}</option>}
          <option value="__new">＋ New project…</option>
        </select>
      </div>
      {!p ? (
        <div className="px-empty">
          <p className="muted small">A project keeps several files together (classes, headers, modules) and runs them as one program. Files are saved in your ByteRush-Data folder.</p>
          <p className="muted small">Projects also get a terminal and 🔀 Git, to save snapshots of your work and upload it to GitHub.</p>
          <div className="row"><button className="primary" onClick={() => void newProject()}>＋ New project</button><button onClick={() => zipIn.current?.click()}>⬆ Import .zip</button></div>
        </div>
      ) : (<>
        <div className="px-tools" role="toolbar" aria-label="Project actions">
          <div className="px-group">
            <div className="px-glabel">Add</div>
            <div className="px-grid three">
              <button title="Create a new, empty file in this project" onClick={() => void newFile()}><span aria-hidden>📄</span>File</button>
              <button title="Create a new folder in this project" onClick={() => void newFolder()}><span aria-hidden>📁</span>Folder</button>
              <button title="Copy files from your computer into this project" onClick={() => addIn.current?.click()}><span aria-hidden>📎</span>Upload</button>
            </div>
          </div>
          <div className="px-group">
            <div className="px-glabel">Tools</div>
            <div className="px-grid">
              <button title="Find text in every file of this project" className={searchOn ? 'on' : ''} aria-pressed={searchOn} onClick={() => setSearchOn((s) => !s)}><span aria-hidden>🔍</span>Search</button>
              {onTool && <button title="Run commands in this project's folder (sandboxed)" onClick={() => onTool('terminal')}><span aria-hidden>⌨️</span>Terminal</button>}
            </div>
            {onTool && <button className="px-git" title="Open Git: save snapshots of your work and upload the project to GitHub" onClick={() => onTool('git')}>
              <span className="px-git-icon" aria-hidden>🔀</span><span className="px-git-text"><b>Git &amp; GitHub</b><small>Save snapshots, upload online</small></span>
            </button>}
            {onTool && <button className="px-git px-intel" title="Project Intelligence: a map of how your files connect, problems with reasons, and what a change could affect" onClick={() => onTool('intel')}>
              <span className="px-git-icon" aria-hidden>🧠</span><span className="px-git-text"><b>Project Intelligence</b><small>{intelHint ?? 'Map, problems, change impact'}</small></span>
            </button>}
          </div>
          <div className="px-group">
            <div className="px-glabel">Zip file</div>
            <div className="px-grid">
              <button title="Download this whole project as one .zip file" onClick={exportZip}><span aria-hidden>⬇️</span>Download</button>
              <button title="Make a new project from a .zip file on your computer" onClick={() => zipIn.current?.click()}><span aria-hidden>⬆️</span>Import</button>
            </div>
          </div>
        </div>
        {searchOn && (
          <div className="px-search">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all files…" onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }} aria-label="Search all files" />
            <div className="px-sopts"><label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Aa</label><label><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> .*</label><button onClick={() => void runSearch()} disabled={searching || !q.trim()}>{searching ? '…' : 'Find'}</button></div>
            {matches && <div className="px-results">{!matches.length ? <p className="muted small">No matches.</p> : matches.map((m, i) => (
              <button key={i} className="px-hit" onClick={() => { ws.openFile(m.path); onReveal(m.path, m.line, m.column); }}><small className="muted">{m.path}:{m.line}</small><code>{m.text.trim().slice(0, 90)}</code></button>))}
              {matches.length >= 300 && <p className="muted small">Showing the first 300 matches.</p>}</div>}
          </div>
        )}
        <div className="px-glabel px-tree-label">Files <span className="px-hint">· ▶ marks the file Run starts from</span></div>
        <div className="px-tree" role="tree">{tree.length ? tree.map((n) => row(n, 0)) : <p className="muted small px-pad">No files yet.</p>}</div>
        <div className="px-foot">
          <button onClick={() => { const n = ask('Rename the project:', p.name); if (n && n !== p.name) void ws.renameProject(n); }}>Rename</button>
          <button onClick={() => { if (window.confirm(`Delete the project "${p.name}" and all its files? This cannot be undone.`)) void ws.removeProject(); }}>Delete project</button>
        </div>
      </>)}
      {ws.error && <div className="err px-err" role="alert">{ws.error} <button className="iconbtn" aria-label="Dismiss" onClick={() => ws.setError('')}>✕</button></div>}
      <input ref={zipIn} type="file" accept=".zip,application/zip" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importZip(f); }} />
      <input ref={addIn} type="file" multiple hidden onChange={(e) => { const l = e.target.files; if (l) void addFiles(l); e.target.value = ''; }} />
    </aside>
  );
}
