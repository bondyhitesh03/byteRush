import { useRef, useState, type ComponentProps } from 'react';
import ProjectTools from './ProjectTools';
import { useHealth } from '../hooks/useHealth';
import type { editor } from 'monaco-editor';
import CodeEditor from './CodeEditor';
import ProjectExplorer from './ProjectExplorer';
import SplitHandle from './SplitHandle';
import type { Workspace } from '../hooks/useWorkspace';
import type { QLang } from '../utils/languages';

type EditorProps = Omit<ComponentProps<typeof CodeEditor>, 'value' | 'onChange' | 'language' | 'path' | 'theme' | 'onSave'>;

// The left half of a Playground: optional 📁 project explorer, file tabs (● = unsaved) and the code editor, plus the resize handle.
export default function WorkspaceEditor({ ws, lang, theme, playgroundCode, editorProps }: { ws: Workspace; lang: QLang; theme: 'dark' | 'light'; playgroundCode: string; editorProps: EditorProps }) {
  const ed = useRef<editor.IStandaloneCodeEditor | null>(null);
  const pendingReveal = useRef<{ line: number; column: number } | null>(null);
  const p = ws.project;
  const [tool, setTool] = useState<'terminal' | 'git' | null>(null);
  const health = useHealth();
  const canProjects = health.loaded && !health.publicMode;
  const dirty = new Set(ws.dirty);
  const reveal = (_path: string, line: number, column: number) => {
    pendingReveal.current = { line, column };
    setTimeout(() => { const e = ed.current; const r = pendingReveal.current; if (!e || !r) return; e.revealLineInCenter(r.line); e.setPosition({ lineNumber: r.line, column: r.column }); e.focus(); pendingReveal.current = null; }, 60);
  };
  return (
    <section className={`editor ${ws.explorer ? 'with-px' : ''}`}>
      <div className="ws">
        {canProjects && (ws.explorer
          ? <ProjectExplorer ws={ws} lang={lang} playgroundCode={playgroundCode} onReveal={reveal} onTool={(t) => { void ws.saveAll(); setTool(t); }} onCollapse={() => ws.setExplorer(false)} />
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
            : <div className="ws-editor"><CodeEditor {...editorProps} theme={theme} value={ws.code} onChange={ws.setCode} language={ws.monacoLang} path={ws.modelPath}
                onSave={p ? () => void ws.saveFile(p.active) : undefined}
                onEditor={(e, m) => { ed.current = e; editorProps.onEditor?.(e, m); }} /></div>}
          {p && tool && <ProjectTools project={p.name} tab={tool} onTab={setTool} onClose={() => setTool(null)} onChanged={() => void ws.reloadFromDisk()} />}
        </div>
      </div>
      <SplitHandle />
    </section>
  );
}
