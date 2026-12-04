import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { intelExplain, type IntelFile, type IntelIssue, type IntelModel, type IntelSeverity } from '../../services/api';
import type { IntelHook } from '../../hooks/useIntel';
import { DEFAULT_EXCLUDES } from '../../hooks/useIntel';
import { CALLABLE, KIND_ICON, LANG_ICON, SEVERITIES, SEVERITY_ICON, SEVERITY_LABEL, TYPEISH, dirOf, impactOf, indexModel, searchModel, symbolLabel, type IntelIndex, type SearchKind } from '../../utils/intel';
import { usePref } from '../../utils/prefs';
import type { QLang } from '../../utils/languages';
import Markdown from '../Markdown';
import Modal from '../Modal';
import IntelMap, { type Selection } from './IntelMap';

const ago = (iso: string) => { if (!iso) return 'never'; const s = Math.round((Date.now() - Date.parse(iso)) / 1000); return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString(); };
const CONF_TIP: Record<string, string> = { confirmed: 'Confirmed: found directly in the code (an import or a resolved call).', likely: 'Likely: the analysis is confident, but it depends on how the code is used.', possible: 'Possible: worth a look; it may be fine.', inferred: 'Inferred: matched by name, not proven by an import or a type.' };
const TERM: Record<string, string> = { dependency: 'A file this one needs: it imports or includes it.', dependent: 'A file that needs this one: it imports or includes it.', symbol: 'A named thing in the code: a function, class or variable.', complexity: 'How many different paths run through a function. Over 10 is hard to follow.', entry: 'A file that starts the program (it has main or runs code at the top).' };
const Tip = ({ term, children }: { term: keyof typeof TERM; children: ReactNode }) => <span className="ix-term" title={TERM[term]}>{children}</span>;

interface Props {
  project: string; lang: QLang; intel: IntelHook; onClose: () => void; onOpen: (file: string, line?: number) => void;
  onBreakpoint?: (file: string, line: number) => void; breakpoints?: Record<string, number[]>; onExample?: () => Promise<boolean>;
}

// 🧠 Project Intelligence: the whole project understood from real parsers. Map in the middle, lists on the left,
// details of whatever you pick on the right.
export default function IntelPanel({ project, lang, intel, onClose, onOpen, onBreakpoint, breakpoints, onExample }: Props) {
  const { model, state, error, changed, auto, setAuto, analyse } = intel;
  const [tab, setTab] = useState<'files' | 'search' | 'problems'>('files');
  const [sel, setSel] = useState<Selection>(null);
  const [motionPref, setMotionPref] = usePref<'auto' | 'reduce'>('byterush-intel-motion', 'auto');
  const sysReduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const reduced = motionPref === 'reduce' || sysReduce;
  const [settings, setSettings] = useState(false);
  const [explain, setExplain] = useState<{ scope: 'project' | 'folder' | 'file'; target?: string } | null>(null);
  const [q, setQ] = useState(''); const [kind, setKind] = useState<SearchKind>('all');
  const ix = useMemo(() => (model ? indexModel(model) : null), [model]);
  const hits = useMemo(() => (model && q ? searchModel(model, q, kind) : []), [model, q, kind]);
  const matches = useMemo(() => new Set(hits.flatMap((h) => [h.file ?? '', h.symbol ?? ''])), [hits]);

  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !explain && !settings) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [onClose, explain, settings]);
  // A selection that no longer exists after re-analysis is cleared.
  useEffect(() => { if (!model || !sel) return; if (sel.type === 'file' && !ix?.files.has(sel.id)) setSel(null); if (sel.type === 'symbol' && !ix?.symbols.has(sel.id)) setSel(null); }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusChip = state === 'analysing' ? { cls: 'busy', text: 'Analysing…' } : state === 'failed' ? { cls: 'bad', text: 'Analysis failed' } : state === 'changed' ? { cls: 'warn', text: `Changes detected${changed.length ? ` (${changed.length} file${changed.length === 1 ? '' : 's'})` : ''}` } : model ? { cls: 'ok', text: 'Up to date' } : { cls: '', text: 'Not analysed' };

  return (
    <div className={`ix ${reduced ? 'still' : ''}`} role="dialog" aria-label="Project Intelligence">
      <header className="ix-top">
        <div className="ix-brand"><span className="ix-logo" aria-hidden>🧠</span><div><b>Project Intelligence</b><small className="muted">{project}</small></div></div>
        <span className={`ix-status ${statusChip.cls}`} role="status"><i />{statusChip.text}</span>
        {model && <div className="ix-stats">
          <span title="Files the engine looked at"><b>{model.stats.files}</b> {model.stats.files === 1 ? 'file' : 'files'}</span>
          <span title={TERM.symbol}><b>{model.stats.symbols}</b> {model.stats.symbols === 1 ? 'symbol' : 'symbols'}</span>
          <span title="Links between files (imports and includes)"><b>{model.stats.dependencies}</b> {model.stats.dependencies === 1 ? 'link' : 'links'}</span>
          <button className="linkbtn" onClick={() => setTab('problems')} title="Open the problem list"><b className={model.stats.bySeverity.critical + model.stats.bySeverity.high ? 'bad' : ''}>{model.stats.issues}</b> {model.stats.issues === 1 ? 'problem' : 'problems'}</button>
          <span className="muted" title={model.analyzedAt}>analysed {ago(model.analyzedAt)}{model.tookMs !== undefined && !model.cached ? ` in ${(model.tookMs / 1000).toFixed(1)} s` : ''}</span>
        </div>}
        <div className="ix-top-actions">
          {model && <label className="ix-switch" title="Re-analyse automatically after you save (only the changed files are parsed again)"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-update</label>}
          <button className="primary" onClick={() => void analyse(false)} disabled={state === 'analysing'} title="Analyse the project (only changed files are parsed again)">{state === 'analysing' ? 'Analysing…' : model ? '↻ Re-analyse' : 'Analyse project'}</button>
          <button className="iconbtn" onClick={() => setSettings(true)} title="Settings: excluded folders, motion" aria-label="Settings">⚙</button>
          <button onClick={onClose} title="Back to the editor (Esc)">← Back to editor</button>
        </div>
      </header>
      {error && <div className="err ix-err" role="alert">{error}</div>}
      {model?.problems.map((p) => <div key={p} className="ix-note small" role="status">{p}</div>)}

      {!model ? (
        <Intro state={state} onAnalyse={() => void analyse(false)} onExample={onExample} lang={lang} />
      ) : ix && (
        <div className="ix-body">
          <aside className="ix-left">
            <div className="ix-tabs" role="tablist">
              {(['files', 'search', 'problems'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'files' ? '📁 Files' : t === 'search' ? '🔍 Search' : `⚠️ Problems ${model.stats.issues ? `(${model.stats.issues})` : ''}`}</button>)}
            </div>
            {tab === 'files' && <FileTree model={model} ix={ix} sel={sel} onSelect={setSel} onOpen={onOpen} />}
            {tab === 'search' && <div className="ix-search">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a function, class, file, variable, import…" autoFocus aria-label="Search the project" />
              <div className="ix-chips">{(['all', 'files', 'functions', 'classes', 'variables', 'dependencies', 'issues'] as SearchKind[]).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)}</button>)}</div>
              <div className="ix-list">{!q ? <p className="muted small ix-pad">Type to search everything the analysis found. Results light up on the map.</p> : !hits.length ? <p className="muted small ix-pad">Nothing matches “{q}”.</p> : hits.map((h, i) => (
                <button key={i} className="ix-hit" onClick={() => { if (h.symbol) setSel({ type: 'symbol', id: h.symbol }); else if (h.file) setSel({ type: 'file', id: h.file }); if (h.issue) setTab('problems'); }} onDoubleClick={() => h.file && onOpen(h.file, h.line)}>
                  <span className="ix-hit-kind">{h.kind === 'functions' ? 'ƒ' : h.kind === 'classes' ? '◆' : h.kind === 'variables' ? '𝑥' : h.kind === 'files' ? '📄' : h.kind === 'issues' ? '⚠' : '📦'}</span>
                  <span><b>{h.label}</b><small className="muted">{h.detail}</small></span>
                </button>))}</div>
            </div>}
            {tab === 'problems' && <Problems model={model} onSelect={setSel} onOpen={onOpen} />}
          </aside>
          <main className="ix-center">
            <IntelMap model={model} ix={ix} selection={sel} matches={matches} scanning={state === 'analysing'} reducedMotion={reduced} onSelect={setSel} onOpen={onOpen} />
          </main>
          <aside className="ix-right">
            {!sel ? <Overview model={model} onExplain={() => setExplain({ scope: 'project' })} onSelect={setSel} />
              : sel.type === 'file' ? <FileInspector key={sel.id} model={model} ix={ix} path={sel.id} onSelect={setSel} onOpen={onOpen} onExplain={() => setExplain({ scope: 'file', target: sel.id })} onReanalyse={() => void analyse(true)} busy={state === 'analysing'} />
                : sel.type === 'folder' ? <FolderInspector model={model} folder={sel.id} onSelect={setSel} onExplain={() => setExplain({ scope: 'folder', target: sel.id })} />
                  : <SymbolInspector key={sel.id} model={model} ix={ix} id={sel.id} onSelect={setSel} onOpen={onOpen} onBreakpoint={onBreakpoint} breakpoints={breakpoints} />}
          </aside>
        </div>
      )}
      {settings && <Settings intel={intel} motion={motionPref} setMotion={setMotionPref} sysReduce={Boolean(sysReduce)} onClose={() => setSettings(false)} model={model} />}
      {explain && model && <Explain project={project} lang={lang} model={model} scope={explain.scope} target={explain.target} onClose={() => setExplain(null)} onOpen={(f) => { setExplain(null); setSel({ type: 'file', id: f }); }} />}
    </div>
  );
}

function Intro({ state, onAnalyse, onExample, lang }: { state: string; onAnalyse: () => void; onExample?: () => Promise<boolean>; lang: QLang }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="ix-intro">
      <div className="ix-orbit" aria-hidden><span /><span /><span /><i>🧠</i></div>
      <h2>See your whole project at once</h2>
      <p className="muted">Project Intelligence reads every file in this project and works out how they fit together: which files use which, what each function calls, and where problems are hiding. It runs on your computer, reads your code without running it, and sends nothing anywhere.</p>
      <ul className="ix-intro-list">
        <li><b>🗺 A live map</b><span>Files as cards, lines for imports, arrows for calls. Click anything to inspect it.</span></li>
        <li><b>⚠️ Problems with reasons</b><span>Compiler errors, missing files, unused code, loops between files. Each says why it matters and how to fix it.</span></li>
        <li><b>💥 Change impact</b><span>Before you edit a file or function, see what else could be affected.</span></li>
      </ul>
      <div className="row">
        <button className="primary ix-go" onClick={onAnalyse} disabled={state === 'analysing'}>{state === 'analysing' ? 'Analysing…' : 'Analyse this project'}</button>
        {onExample && <button onClick={async () => { setBusy(true); await onExample(); setBusy(false); }} disabled={busy} title={`Creates a small ${lang === 'cpp' ? 'C++' : lang === 'js' ? 'JavaScript' : lang[0].toUpperCase() + lang.slice(1)} project with a few deliberate problems`}>{busy ? 'Creating…' : '🧪 Try it on an example project'}</button>}
      </div>
      {state === 'analysing' && <div className="ix-scanline" aria-hidden><span /></div>}
    </div>
  );
}

function Overview({ model, onExplain, onSelect }: { model: IntelModel; onExplain: () => void; onSelect: (s: Selection) => void }) {
  const entries = model.files.filter((f) => f.entry);
  const real = new Map<string, number>(); for (const x of model.issues) if (x.severity !== 'info') real.set(x.file, (real.get(x.file) ?? 0) + 1); // notes (info) do not count here
  const top = [...real.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([p, n]) => ({ f: model.files.find((x) => x.path === p)!, n })).filter((x) => x.f);
  return (
    <div className="ix-insp">
      <h3>Project overview</h3>
      <p className="muted small">Click a file, folder or function on the map to see its details here. Double-click opens it in the editor.</p>
      <div className="ix-sec"><div className="ix-label"><Tip term="entry">Starts at</Tip></div>{entries.length ? entries.map((f) => <button key={f.path} className="ix-link" onClick={() => onSelect({ type: 'file', id: f.path })}>▶ {f.path}</button>) : <p className="muted small">No entry point found (no main function or top-level code).</p>}</div>
      <div className="ix-sec"><div className="ix-label">Problems by severity</div>
        <div className="ix-sevbar">{SEVERITIES.map((s) => <span key={s} className={`s-${s}`} title={`${model.stats.bySeverity[s]} ${SEVERITY_LABEL[s]}`}>{SEVERITY_ICON[s]} {model.stats.bySeverity[s]}</span>)}</div></div>
      {top.length > 0 && <div className="ix-sec"><div className="ix-label">Files with the most problems</div>{top.map(({ f, n }) => <button key={f.path} className="ix-link" onClick={() => onSelect({ type: 'file', id: f.path })}><span>{LANG_ICON[f.lang]} {f.path}</span> <small className="muted">{n}</small></button>)}</div>}
      <div className="ix-sec"><div className="ix-label">Libraries used</div><div className="ix-tags">{model.externals.length ? model.externals.slice(0, 18).map((x) => <span key={x.name} className={`ix-tag ${x.kind}`} title={`${x.kind === 'std' ? 'Standard library' : 'External package'} · used in ${x.files.join(', ')}`}>{x.kind === 'std' ? '📚' : '📦'} {x.name}</span>) : <span className="muted small">None</span>}</div></div>
      <div className="ix-sec"><div className="ix-label">What each language could be analysed with</div>
        {Object.entries(model.capabilities).map(([k, c]) => <div key={k} className={`ix-cap ${c.level}`}><b>{k === 'js' ? 'JavaScript' : k === 'c' ? 'C / C++' : k === 'ts' ? 'TypeScript' : k[0].toUpperCase() + k.slice(1)}</b> <span>{c.level === 'full' ? 'full' : c.level === 'limited' ? 'limited' : 'not available'}</span><small className="muted">{c.tool}{c.note ? ` · ${c.note}` : ''}</small></div>)}</div>
      <button className="ix-ai" onClick={onExplain}>✨ Explain this project (AI)</button>
    </div>
  );
}

function FileTree({ model, ix, sel, onSelect, onOpen }: { model: IntelModel; ix: IntelIndex; sel: Selection; onSelect: (s: Selection) => void; onOpen: (f: string, l?: number) => void }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const folders = [...new Set(['', ...model.folders])].sort();
  const childrenOf = (dir: string) => ({ dirs: folders.filter((d) => d && dirOf(d) === dir), files: model.files.filter((f) => dirOf(f.path) === dir).sort((a, b) => a.path.localeCompare(b.path)) });
  const icon = (f: IntelFile) => (f.kind === 'test' ? '🧪' : f.kind === 'config' ? '⚙️' : f.kind === 'doc' ? '📝' : f.kind === 'asset' ? '🖼' : LANG_ICON[f.lang] ?? '📄');
  const render = (dir: string, depth: number): ReactNode => {
    const { dirs, files } = childrenOf(dir);
    return <>
      {dirs.map((d) => <div key={d}>
        <button className={`ix-tree-row dir ${sel?.type === 'folder' && sel.id === d ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => { onSelect({ type: 'folder', id: d }); setClosed((c) => { const n = new Set(c); if (n.has(d)) n.delete(d); else n.add(d); return n; }); }}>{closed.has(d) ? '▸' : '▾'} 📁 {d.split('/').pop()}</button>
        {!closed.has(d) && render(d, depth + 1)}
      </div>)}
      {files.map((f) => {
        const worst = SEVERITIES.find((s) => (ix.issuesByFile.get(f.path) ?? []).some((x) => x.severity === s));
        return <button key={f.path} className={`ix-tree-row ${sel?.type === 'file' && sel.id === f.path ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => onSelect({ type: 'file', id: f.path })} onDoubleClick={() => onOpen(f.path)} title={`${f.path} · ${f.purpose.text}`}>
          <span>{icon(f)} {f.path.split('/').pop()}{f.entry && <em className="ix-mini" title="Starts the program">▶</em>}</span>
          {worst && <span className={`ix-pill s-${worst}`} title={`${f.counts.issues} problem(s)`}>{SEVERITY_ICON[worst]} {f.counts.issues}</span>}
        </button>;
      })}
    </>;
  };
  return <div className="ix-list ix-tree">{render('', 0)}<p className="muted small ix-pad">Double-click a file to open it in the editor.</p></div>;
}

function Problems({ model, onSelect, onOpen }: { model: IntelModel; onSelect: (s: Selection) => void; onOpen: (f: string, l?: number) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState<Set<IntelSeverity>>(new Set(['critical', 'high', 'medium', 'low', 'info']));
  if (!model.issues.length) return <div className="ix-list"><p className="ix-pad">✅ No problems found.</p><p className="muted small ix-pad">The analysis found no compiler errors, missing files, unused code or risky patterns.</p></div>;
  return (
    <div className="ix-list">
      <div className="ix-chips sev">{SEVERITIES.map((s) => <button key={s} className={shown.has(s) ? 'on' : ''} onClick={() => setShown((c) => { const n = new Set(c); if (n.has(s)) n.delete(s); else n.add(s); return n; })} disabled={!model.stats.bySeverity[s]}>{SEVERITY_ICON[s]} {SEVERITY_LABEL[s]} {model.stats.bySeverity[s]}</button>)}</div>
      {SEVERITIES.filter((s) => shown.has(s)).map((s) => {
        const list = model.issues.filter((x) => x.severity === s);
        if (!list.length) return null;
        return <div key={s}><div className={`ix-sevhead s-${s}`}>{SEVERITY_ICON[s]} {SEVERITY_LABEL[s]} · {list.length}</div>
          {list.slice(0, 200).map((x) => <IssueRow key={x.id} x={x} open={open === x.id} onToggle={() => { setOpen(open === x.id ? null : x.id); onSelect({ type: 'file', id: x.file }); }} onOpen={onOpen} />)}</div>;
      })}
    </div>
  );
}
function IssueRow({ x, open, onToggle, onOpen }: { x: IntelIssue; open: boolean; onToggle: () => void; onOpen: (f: string, l?: number) => void }) {
  return (
    <div className={`ix-issue s-${x.severity} ${open ? 'open' : ''}`}>
      <button className="ix-issue-head" onClick={onToggle} aria-expanded={open}><b>{x.title}</b><small className="muted">{x.file}:{x.line}</small><span className="ix-msg">{x.message}</span></button>
      {open && <div className="ix-issue-body small">
        <p><b>Why it matters:</b> {x.why}</p>
        <p><b>How to fix:</b> {x.fix}</p>
        <p className="muted"><span className={`ix-conf ${x.confidence}`} title={CONF_TIP[x.confidence]}>{x.confidence}</span> · found by the {x.source === 'compiler' ? 'compiler' : x.source === 'parser' ? 'parser' : 'project analysis'}</p>
        <div className="row"><button className="primary" onClick={() => onOpen(x.file, x.line)}>Go to the code →</button>{x.related && <button onClick={() => onOpen(x.related!.file, x.related!.line)}>Open the other copy</button>}</div>
      </div>}
    </div>
  );
}

function Impact({ model, ix, target, onOpen }: { model: IntelModel; ix: IntelIndex; target: { file: string } | { symbol: string }; onOpen: (f: string, l?: number) => void }) {
  const im = useMemo(() => impactOf(model, ix, target), [model, ix, target]);
  const list = (items: { file: string; line?: number; label: string; reason: string }[], empty: string) => (items.length ? items.map((i, k) => <button key={k} className="ix-link" onClick={() => onOpen(i.file, i.line)}><span>{i.label}</span><small className="muted">{i.reason}</small></button>) : <p className="muted small">{empty}</p>);
  return (
    <div className="ix-impact">
      <p className="small muted">What could be affected if you change this. Nothing here is a prediction that it <i>will</i> break: it shows where to look.</p>
      <div className="ix-label ok">✔ Confirmed dependents ({im.confirmed.length})</div>{list(im.confirmed, 'Nothing in the project uses it directly.')}
      <div className="ix-label warn">? Possibly affected ({im.possible.length})</div>{list(im.possible, 'No indirect users found.')}
      <div className="ix-label">🧪 Tests to run ({im.tests.length})</div>{im.tests.length ? im.tests.map((t) => <button key={t.file} className="ix-link" onClick={() => onOpen(t.file)}><span>{t.file}</span><small className="muted">{t.how === 'imports it' ? 'depends on it' : 'name matches (likely)'}</small></button>) : <p className="muted small">No test files found for it.</p>}
    </div>
  );
}

function FileInspector({ model, ix, path, onSelect, onOpen, onExplain, onReanalyse, busy }: { model: IntelModel; ix: IntelIndex; path: string; onSelect: (s: Selection) => void; onOpen: (f: string, l?: number) => void; onExplain: () => void; onReanalyse: () => void; busy: boolean }) {
  const f = ix.files.get(path);
  const [view, setView] = useState<'details' | 'impact'>('details');
  if (!f) return null;
  const users = ix.importers.get(path) ?? []; const uses = ix.imports.get(path) ?? [];
  const syms = f.symbols.filter((s) => (CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) && s.scope !== 'local');
  const vars = f.symbols.filter((s) => ['variable', 'constant', 'field'].includes(s.kind));
  const issues = ix.issuesByFile.get(path) ?? [];
  const mine = new Set(f.symbols.map((s) => s.id));
  const out = model.calls.filter((c) => c.file === path && !mine.has(c.to));
  const maxCx = Math.max(0, ...f.symbols.map((s) => s.complexity ?? 0));
  return (
    <div className="ix-insp">
      <div className="ix-insp-head"><span className="ix-big">{LANG_ICON[f.lang] ?? '📄'}</span><div><h3>{path.split('/').pop()}</h3><small className="muted">{path}</small></div></div>
      <p className="ix-purpose">{f.purpose.text}<small className="muted"> · {f.purpose.from === 'comment' ? 'from the file\'s own comment' : 'summary of what it contains'}</small></p>
      <div className="ix-actions">
        <button className="primary" onClick={() => onOpen(path)}>Open in editor</button>
        <button className={view === 'impact' ? 'on' : ''} onClick={() => setView(view === 'impact' ? 'details' : 'impact')}>💥 Change impact</button>
        <button onClick={onExplain}>✨ Explain</button>
        <button onClick={onReanalyse} disabled={busy} title="Parse every file again from scratch">↻ Analyse again</button>
      </div>
      {f.structure !== 'full' && f.structure !== 'clang' && f.lang && <div className="ix-note small">{f.structure === 'unsupported' ? 'This language is listed but not analysed.' : f.structure === 'unavailable' ? 'Structure is not available for this file (see the language notes in the overview).' : f.note || 'This file could not be analysed.'}</div>}
      {view === 'impact' ? <Impact model={model} ix={ix} target={{ file: path }} onOpen={onOpen} /> : <>
        <div className="ix-grid">
          <span><b>{f.counts.functions}</b>functions</span><span><b>{f.counts.classes}</b>classes</span><span><b>{f.counts.imports}</b>imports</span>
          <span><b>{f.lines}</b>lines</span><span title={TERM.complexity}><b>{maxCx || '–'}</b>max complexity</span><span><b className={issues.length ? 'bad' : ''}>{issues.length}</b>problems</span>
        </div>
        <Section title={`Uses (${uses.length})`} tip="dependency">{uses.length ? uses.map((u) => <button key={u} className="ix-link" onClick={() => onSelect({ type: 'file', id: u })}>→ {u}</button>) : <p className="muted small">No other project files.</p>}</Section>
        <Section title={`Used by (${users.length})`} tip="dependent">{users.length ? users.map((u) => <button key={u} className="ix-link" onClick={() => onSelect({ type: 'file', id: u })}>← {u}</button>) : <p className="muted small">No other file imports it{f.entry ? ' (it starts the program)' : ''}.</p>}</Section>
        <Section title={`Imports (${f.imports.length})`}>{f.imports.map((i, k) => <div key={k} className="ix-imp"><button className="ix-link" disabled={!i.resolved} onClick={() => i.resolved && onSelect({ type: 'file', id: i.resolved })}>{i.module}</button><span className={`ix-tag ${i.kind}`} title={i.kind === 'local' ? 'A file in this project' : i.kind === 'std' ? 'Standard library' : i.kind === 'external' ? 'An outside package' : 'Not found anywhere'}>{i.kind === 'std' ? 'standard' : i.kind}</span><button className="linkbtn small" onClick={() => onOpen(path, i.line)}>line {i.line}</button></div>)}</Section>
        <Section title={`Functions & classes (${syms.length})`} open>{syms.map((s) => <button key={s.id} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: s.id })}><span><span className="ix-kind">{KIND_ICON[s.kind]}</span> {s.qual}{s.params ? `(${s.params.length})` : ''}{s.recursive ? ' ↻' : ''}</span><small className="muted">line {s.line}{(ix.callsTo.get(s.id)?.length ?? 0) ? ` · ${ix.callsTo.get(s.id)!.length} call${ix.callsTo.get(s.id)!.length === 1 ? "" : "s"}` : ''}</small></button>)}</Section>
        {vars.length > 0 && <Section title={`Variables & constants (${vars.length})`}>{vars.map((s) => <button key={s.id} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: s.id })}><span><span className="ix-kind">{KIND_ICON[s.kind]}</span> {s.qual}</span><small className="muted">{s.kind} · line {s.line}</small></button>)}</Section>}
        {out.length > 0 && <Section title={`Calls into other files (${out.length})`}>{out.slice(0, 40).map((c, k) => <button key={k} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: c.to })}><span>{symbolLabel(ix, c.to)}</span><small className="muted">line {c.line}{c.confidence === 'inferred' ? ' · inferred' : ''}</small></button>)}</Section>}
        <Section title={`Problems (${issues.length})`} open={issues.length > 0}>{issues.length ? issues.map((x) => <IssueRow key={x.id} x={x} open={false} onToggle={() => onOpen(x.file, x.line)} onOpen={onOpen} />) : <p className="muted small">None found.</p>}</Section>
      </>}
    </div>
  );
}

function FolderInspector({ model, folder, onSelect, onExplain }: { model: IntelModel; folder: string; onSelect: (s: Selection) => void; onExplain: () => void }) {
  const files = model.files.filter((f) => f.path.startsWith(`${folder}/`));
  const inside = new Set(files.map((f) => f.path));
  const out = model.edges.filter((e) => inside.has(e.from) && !inside.has(e.to)); const inn = model.edges.filter((e) => !inside.has(e.from) && inside.has(e.to));
  return (
    <div className="ix-insp">
      <div className="ix-insp-head"><span className="ix-big">📁</span><div><h3>{folder.split('/').pop()}</h3><small className="muted">{folder}/ · {files.length} files</small></div></div>
      <div className="ix-actions"><button onClick={onExplain}>✨ Explain this folder</button></div>
      <div className="ix-grid"><span><b>{files.length}</b>files</span><span><b>{out.length}</b>links out</span><span><b>{inn.length}</b>links in</span></div>
      <Section title="Files" open>{files.map((f) => <button key={f.path} className="ix-link" onClick={() => onSelect({ type: 'file', id: f.path })}><span>{LANG_ICON[f.lang] ?? '📄'} {f.path.slice(folder.length + 1)}</span><small className="muted">{f.purpose.text.slice(0, 60)}</small></button>)}</Section>
    </div>
  );
}

function SymbolInspector({ model, ix, id, onSelect, onOpen, onBreakpoint, breakpoints }: { model: IntelModel; ix: IntelIndex; id: string; onSelect: (s: Selection) => void; onOpen: (f: string, l?: number) => void; onBreakpoint?: (f: string, l: number) => void; breakpoints?: Record<string, number[]> }) {
  const hit = ix.symbols.get(id);
  const [view, setView] = useState<'details' | 'refs' | 'impact'>('details');
  if (!hit) return null;
  const { file, sym } = hit;
  const callers = (ix.callsTo.get(id) ?? []).filter((c) => c.from !== id);
  const callees = ix.callsFrom.get(id) ?? [];
  const refs = (model.refIndex[sym.name] ?? []);
  const issues = (ix.issuesByFile.get(file.path) ?? []).filter((x) => x.line >= sym.line && x.line <= (sym.endLine ?? sym.line));
  const callable = CALLABLE.has(sym.kind);
  const bpLine = callable && (sym.endLine ?? sym.line) > sym.line ? sym.line + 1 : sym.line;
  const hasBp = breakpoints?.[file.path]?.includes(bpLine);
  const instances = TYPEISH.has(sym.kind) ? callers.filter((c) => c.kind === 'creates') : [];
  const subclasses = TYPEISH.has(sym.kind) ? model.files.flatMap((f) => f.symbols.filter((s) => (s.bases ?? []).concat(s.implements ?? []).some((b) => b.replace(/<.*/, '').split(/[.:]/).pop() === sym.name)).map((s) => ({ f, s }))) : [];
  return (
    <div className="ix-insp">
      <div className="ix-insp-head"><span className="ix-big ix-kind">{KIND_ICON[sym.kind] ?? '·'}</span><div><h3>{sym.qual}</h3><small className="muted">{sym.kind} in {file.path}:{sym.line}</small></div></div>
      {sym.doc && <p className="ix-purpose">{sym.doc}</p>}
      <code className="ix-sig">{sym.kind === 'class' || TYPEISH.has(sym.kind) ? `${sym.kind} ${sym.name}${sym.bases?.length ? ` extends ${sym.bases.join(', ')}` : ''}${sym.implements?.length ? ` implements ${sym.implements.join(', ')}` : ''}` : callable ? `${sym.name}(${(sym.params ?? []).join(', ')})${sym.returns ? ` → ${sym.returns}` : ''}` : `${sym.name}${sym.type ? `: ${sym.type}` : ''}`}</code>
      <div className="ix-badges">{sym.recursive && <span className="ix-tag" title={sym.recursive === 'direct' ? 'It calls itself' : 'It is part of a loop of functions calling each other'}>↻ {sym.recursive === 'direct' ? 'recursive' : 'mutually recursive'}</span>}
        {sym.complexity !== undefined && <span className={`ix-tag ${sym.complexity > 10 ? 'missing' : ''}`} title={TERM.complexity}>complexity {sym.complexity}</span>}
        {sym.scope && <span className="ix-tag" title="Where the name can be used">{sym.scope} scope</span>}{sym.async && <span className="ix-tag">async</span>}</div>
      <div className="ix-actions">
        <button className="primary" onClick={() => onOpen(file.path, sym.line)}>Go to definition</button>
        <button className={view === 'refs' ? 'on' : ''} onClick={() => setView(view === 'refs' ? 'details' : 'refs')}>🔎 References ({callers.length + refs.length})</button>
        <button className={view === 'impact' ? 'on' : ''} onClick={() => setView(view === 'impact' ? 'details' : 'impact')}>💥 Change impact</button>
        {callable && onBreakpoint && <button onClick={() => onBreakpoint(file.path, bpLine)} title={`Pause the debugger at line ${bpLine} of ${file.path} (Debug tab)`}>{hasBp ? '● Remove breakpoint' : '● Breakpoint'}</button>}
      </div>
      {view === 'impact' ? <Impact model={model} ix={ix} target={{ symbol: id }} onOpen={onOpen} />
        : view === 'refs' ? <>
          <Section title={`Call sites (${callers.length})`} open>{callers.length ? callers.map((c, k) => <button key={k} className="ix-link" onClick={() => onOpen(c.file, c.line)}><span>{symbolLabel(ix, c.from)}</span><small className="muted">{c.file}:{c.line} · <span title={CONF_TIP[c.confidence]}>{c.confidence}</span></small></button>) : <p className="muted small">No calls found.</p>}</Section>
          <Section title={`Every mention of “${sym.name}” (${refs.length})`} open><p className="muted small">Places the name appears in project files (it may be a different thing with the same name).</p>{refs.slice(0, 120).map(([p, l], k) => <button key={k} className="ix-link" onClick={() => onOpen(p, l)}>{p}:{l}</button>)}</Section>
        </> : <>
          {callable && <Section title={`Called by (${callers.length})`} open>{callers.length ? callers.map((c, k) => <button key={k} className="ix-link" onClick={() => c.from.startsWith('file:') ? onOpen(c.file, c.line) : onSelect({ type: 'symbol', id: c.from })}><span>{symbolLabel(ix, c.from)}</span><small className="muted">line {c.line}{c.confidence === 'inferred' ? ' · inferred' : ''}</small></button>) : <p className="muted small">Nothing in the project calls it.</p>}</Section>}
          {callable && <Section title={`Calls (${callees.length})`} open>{callees.length ? callees.map((c, k) => <button key={k} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: c.to })}><span>{symbolLabel(ix, c.to)}</span><small className="muted">{c.to.split('#')[0]}{c.confidence === 'inferred' ? ' · inferred' : ''}</small></button>) : <p className="muted small">It calls no other project function (library calls are not listed).</p>}</Section>}
          {TYPEISH.has(sym.kind) && <Section title={`Created at (${instances.length})`} open>{instances.length ? instances.map((c, k) => <button key={k} className="ix-link" onClick={() => onOpen(c.file, c.line)}>{c.file}:{c.line}</button>) : <p className="muted small">No place creates it directly.</p>}</Section>}
          {TYPEISH.has(sym.kind) && <Section title={`Members (${file.symbols.filter((s) => s.parent === sym.qual || s.parent === sym.name).length})`} open>{file.symbols.filter((s) => s.parent === sym.qual || s.parent === sym.name).map((s) => <button key={s.id} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: s.id })}><span><span className="ix-kind">{KIND_ICON[s.kind]}</span> {s.name}</span><small className="muted">{s.kind}</small></button>)}</Section>}
          {subclasses.length > 0 && <Section title={`Subclasses / implementations (${subclasses.length})`} open>{subclasses.map(({ f, s }) => <button key={s.id} className="ix-link" onClick={() => onSelect({ type: 'symbol', id: s.id })}>{s.qual} <small className="muted">{f.path}</small></button>)}</Section>}
          {sym.params && sym.params.length > 0 && <Section title="Parameters">{sym.params.map((p) => <div key={p} className="mono small ix-pad0">{p}</div>)}</Section>}
          <Section title={`Problems (${issues.length})`} open={issues.length > 0}>{issues.length ? issues.map((x) => <IssueRow key={x.id} x={x} open={false} onToggle={() => onOpen(x.file, x.line)} onOpen={onOpen} />) : <p className="muted small">None found.</p>}</Section>
        </>}
    </div>
  );
}

function Section({ title, children, open = false, tip }: { title: string; children: ReactNode; open?: boolean; tip?: keyof typeof TERM }) {
  return <details className="ix-sec" open={open}><summary className="ix-label">{tip ? <Tip term={tip}>{title}</Tip> : title}</summary><div>{children}</div></details>;
}

function Settings({ intel, motion, setMotion, sysReduce, onClose, model }: { intel: IntelHook; motion: 'auto' | 'reduce'; setMotion: (m: 'auto' | 'reduce') => void; sysReduce: boolean; onClose: () => void; model?: IntelModel }) {
  const [text, setText] = useState(intel.excludes.join('\n'));
  const save = () => { intel.setExcludes(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)); onClose(); };
  return (
    <Modal title="Project Intelligence settings" onClose={onClose}>
      <label className="ix-label" htmlFor="ix-ex">Skip these folders or files</label>
      <p className="muted small">One per line. A name skips every folder with that name; a path (like <code>src/generated</code>) skips just that one.</p>
      <textarea id="ix-ex" className="ix-ex" rows={8} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <div className="row"><button className="primary" onClick={save}>Save and re-analyse</button><button onClick={() => setText(DEFAULT_EXCLUDES.join('\n'))}>Restore defaults</button></div>
      <hr />
      <label className="ix-switch"><input type="checkbox" checked={motion === 'reduce' || sysReduce} disabled={sysReduce} onChange={(e) => setMotion(e.target.checked ? 'reduce' : 'auto')} /> Reduce motion (no scanning sweep or flowing lines){sysReduce ? ' · on because your system asks for it' : ''}</label>
      <label className="ix-switch"><input type="checkbox" checked={intel.auto} onChange={(e) => intel.setAuto(e.target.checked)} /> Re-analyse automatically after saving</label>
      {model && <p className="muted small">Saved analysis: {model.stats.files} files, {model.stats.symbols} symbols. It lives in your ByteRush data folder and never leaves your computer.</p>}
    </Modal>
  );
}

function Explain({ project, lang, model, scope, target, onClose, onOpen }: { project: string; lang: QLang; model: IntelModel; scope: 'project' | 'folder' | 'file'; target?: string; onClose: () => void; onOpen: (f: string) => void }) {
  const [level, setLevel] = usePref<'beginner' | 'advanced'>('byterush-intel-level', 'beginner');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ answer: string; unknowns: string[]; mentioned: string[] } | null>(null);
  const [err, setErr] = useState('');
  const presets = scope === 'project' ? ['Explain this project', 'How does the application start?', 'Explain the folder structure', 'How do the files depend on each other?', 'How does data move through this application?'] : scope === 'folder' ? ['What is this folder for?', 'How do these files work together?'] : ['What does this file do?', 'What happens when its main function runs?', 'Which other files rely on it, and why?'];
  const ask = async (qq?: string) => {
    setBusy(true); setErr(''); setRes(null);
    const r = await intelExplain(project, { scope, target, level, question: qq ?? question });
    setBusy(false);
    if (!r.ok) setErr(r.message); else setRes(r);
  };
  return (
    <Modal title={`✨ Explain ${scope === 'project' ? 'this project' : target}`} onClose={onClose} wide>
      <div className="ix-explain">
        <p className="ix-disclose small">🔒 This sends the analysis (file names, functions, imports, calls and problems) {scope === 'file' ? <>and the text of <b>{target}</b> </> : ''}to your AI provider, using your own key. Nothing else is sent, and nothing is sent until you press a button.</p>
        <div className="row"><div className="seg">{(['beginner', 'advanced'] as const).map((l) => <button key={l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>{l === 'beginner' ? '🌱 Beginner' : '🧑‍💻 Advanced'}</button>)}</div></div>
        <div className="ix-chips">{presets.map((p) => <button key={p} onClick={() => { setQuestion(p); void ask(p); }} disabled={busy}>{p}</button>)}</div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void ask(); }}><input className="ix-q" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Or ask your own question about it…" /><button className="primary" disabled={busy}>{busy ? 'Thinking…' : 'Explain'}</button></form>
        {busy && <div className="ix-scanline" aria-hidden><span /></div>}
        {err && <div className="err small">{err}</div>}
        {res && <div className="ix-answer">
          <Markdown text={res.answer} lang={lang} />
          {res.unknowns.length > 0 && <div className="ix-note small"><b>Could not be determined from the code:</b><ul>{res.unknowns.map((u) => <li key={u}>{u}</li>)}</ul></div>}
          {res.mentioned.length > 0 && <div className="ix-tags">{res.mentioned.map((m) => <button key={m} className="ix-tag local" onClick={() => onOpen(m)}>📄 {m}</button>)}</div>}
          <p className="muted small">AI explanation built from the analysis of {model.stats.files} files. Check important details in the code.</p>
        </div>}
      </div>
    </Modal>
  );
}
