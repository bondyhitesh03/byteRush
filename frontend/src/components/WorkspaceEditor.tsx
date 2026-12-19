import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import ProjectTools from './ProjectTools';
import { useHealth } from '../hooks/useHealth';
import type { editor } from 'monaco-editor';
import CodeEditor, { type IntelMarker } from './CodeEditor';
import ProjectExplorer from './ProjectExplorer';
import SplitHandle from './SplitHandle';
import IntelPanel from './intel/IntelPanel';
import { EXAMPLE_NAME, exampleProject } from './intel/examples';
import { useIntel } from '../hooks/useIntel';
import type { Workspace } from '../hooks/useWorkspace';
import type { QLang } from '../utils/languages';

type EditorProps = Omit<ComponentProps<typeof CodeEditor>, 'value' | 'onChange' | 'language' | 'path' | 'theme' | 'onSave'>;
const SEV: Record<string, IntelMarker['severity']> = { critical: 'error', high: 'warning', medium: 'warning', low: 'info', info: 'info' };

// The left half of a Playground: optional 📁 project explorer, file tabs (● = unsaved) and the code editor, plus the resize handle.
export default function WorkspaceEditor({ ws, lang, theme, playgroundCode, editorProps, debug }: { ws: Workspace; lang: QLang; theme: 'dark' | 'light'; playgroundCode: string; editorProps: EditorProps; debug?: { bps: Record<string, number[]>; toggle: (file: string, line: number) => void } }) {
  const ed = useRef<editor.IStandaloneCodeEditor | null>(null);
  const pendingReveal = useRef<{ line: number; column: number } | null>(null);
  const p = ws.project;
  const [tool, setTool] = useState<'terminal' | 'git' | null>(null);
  const [intelOpen, setIntelOpen] = useState(false);
  const health = useHealth();
  const canProjects = health.loaded && !health.publicMode;
  const dirty = new Set(ws.dirty);
  // Changes the analysis cares about: files added, removed, renamed or saved (not every keystroke).
  const signal = useMemo(() => (p ? Object.entries(p.files).map(([k, f]) => `${k}:${f.saved.length}`).join('|') : ''), [p?.files]); // eslint-disable-line react-hooks/exhaustive-deps
  const intel = useIntel(canProjects ? p?.name : undefined, signal);
  const reveal = (_path: string, line: number, column: number) => {
    pendingReveal.current = { line, column };
    setTimeout(() => { const e = ed.current; const r = pendingReveal.current; if (!e || !r) return; e.revealLineInCenter(r.line); e.setPosition({ lineNumber: r.line, column: r.column }); e.focus(); pendingReveal.current = null; }, 60);
  };
  const openAt = (path: string, line?: number) => { setIntelOpen(false); ws.openFile(path); if (line) reveal(path, line, 1); };
  // Findings for the file on screen, shown in the editor next to the compiler's own errors.
  const intelMarkers = useMemo<IntelMarker[]>(() => {
    if (!intel.model || !p) return [];
    return intel.model.issues.filter((x) => x.file === p.active && x.source !== 'compiler').slice(0, 200)
      .map((x) => ({ line: x.line, severity: SEV[x.severity], message: `${x.title}: ${x.message}${x.confidence !== 'confirmed' ? ` (${x.confidence})` : ''}\n${x.fix}` }));
  }, [intel.model, p?.active]); // eslint-disable-line react-hooks/exhaustive-deps
  // After creating the example project, analyse it as soon as it is open.
  const analyseNext = useRef<string | null>(null);
  useEffect(() => { if (p && analyseNext.current === p.name) { analyseNext.current = null; void intel.analyse(false); } }, [p?.name, intel.analyse]); // eslint-disable-line react-hooks/exhaustive-deps
  const makeExample = async () => {
    const ex = exampleProject(lang);
    const names = new Set(ws.projects.map((x) => x.name));
    let name = EXAMPLE_NAME; for (let i = 2; names.has(name); i++) name = `${EXAMPLE_NAME} ${i}`;
    await ws.saveAll();
    analyseNext.current = name;
    const ok = await ws.newProject(name, ex.files, ex.main);
    if (!ok) analyseNext.current = null;
    return ok;
  };
  const m = intel.model;
  const hint = !m ? undefined : intel.state === 'analysing' ? 'Analysing…' : intel.state === 'changed' ? 'Changes detected: open to update' : `${m.stats.files} files · ${m.stats.issues} problem${m.stats.issues === 1 ? '' : 's'}`;
  return (
    <section className={`editor ${ws.explorer ? 'with-px' : ''}`}>
      <div className="ws">
        {canProjects && (ws.explorer
          ? <ProjectExplorer ws={ws} lang={lang} playgroundCode={playgroundCode} onReveal={reveal} intelHint={hint} onTool={(t) => { void ws.saveAll(); if (t === 'intel') setIntelOpen(true); else setTool(t); }} onCollapse={() => ws.setExplorer(false)} />
          : <button className="px-rail" onClick={() => ws.setExplorer(true)} title="Show project files (projects with several files)" aria-label="Show project files" aria-expanded={false}>
              <span className="px-rail-chev" aria-hidden="true">›</span><span className="px-rail-icon" aria-hidden="true">📁</span><span className="px-rail-text">{p ? p.name : 'Files'}</span>
            </button>)}
        <div className="ws-main">
          {p && (
            <div className="ws-tabs" role="tablist" aria-label="Open files">
              {p.tabs.map((t) => (
                <div key={t} role="tab" aria-selected={p.active === t} className={`ws-tab ${p.active === t ? 'on' : ''}`} title={t}>
                  <button className="ws-tabname" onClick={() => ws.openFile(t)}>{t.split('/').pop()}{p.main === t && <span className="px-main" aria-label="main file">▶</span>}</button>
                  {dirty.has(t) ? <span className="px-dot" title="Unsaved changes (Ctrl/⌘ + S saves)">●</span> : null}
                  <button className="ws-x" aria-label={`Close ${t}`} onClick={() => void ws.closeTab(t)}>×</button>
                </div>
              ))}
              <span className="ws-status muted small">{ws.saving ? 'Saving…' : dirty.size ? `${dirty.size} unsaved` : 'All saved'}</span>
            </div>
          )}
          {p && !p.active
            ? <div className="out empty"><div className="big">📁</div><p>Open a file from the list on the left.</p></div>
            : <div className="ws-editor"><CodeEditor {...editorProps} theme={theme} value={ws.code} onChange={ws.setCode} language={ws.monacoLang} path={ws.modelPath} intelMarkers={intelMarkers}
                onSave={p ? () => void ws.saveFile(p.active) : undefined}
                onEditor={(e, mo) => { ed.current = e; editorProps.onEditor?.(e, mo); }} /></div>}
          {p && tool && <ProjectTools project={p.name} tab={tool} onTab={setTool} onClose={() => setTool(null)} onChanged={() => void ws.reloadFromDisk()} onOpen={openAt} />}
        </div>
      </div>
      {p && intelOpen && <IntelPanel project={p.name} lang={lang} intel={intel} onClose={() => setIntelOpen(false)} onOpen={openAt} onExample={makeExample}
        onBreakpoint={debug ? (f, l) => debug.toggle(f, l) : undefined} breakpoints={debug?.bps} />}
      <SplitHandle />
    </section>
  );
}
