import { useEffect, useMemo, useState, type ReactNode } from 'react';
import SuggestToggle from './SuggestToggle';
import TranslateButton from './TranslateButton';
import { formatCode } from '../utils/formatCode';
import type { QLang } from '../utils/languages';
import OutputPanel from './OutputPanel';
import InputPanel from './InputPanel';
import ErrorCoach from './ErrorCoach';
import IntelRelated from './intel/IntelRelated';
import { useRun } from '../hooks/useRun';
import RunButton from './RunButton';
import { downloadViaLink } from '../utils/download';
import { starterFor } from '../utils/languages';
import type { RunResult } from '../types/run';
import WorkspaceEditor from './WorkspaceEditor';
import ToolButton from './ToolButton';
import CodeHistory, { useAutoCheckpoint } from './CodeHistory';
import { useWorkspace } from '../hooks/useWorkspace';
import { useHealth } from '../hooks/useHealth';
import DebugPanel from './DebugPanel';
import AiPanel from './AiPanel';
import type { AiMarker } from './CodeEditor';
import { useEditorRef } from '../hooks/useEditorRef';
import { runCases } from '../services/api';
import { useDebugger, useDebugEditor } from '../hooks/useDebugger';

type Lang = 'c' | 'cpp' | 'python';
const SPEC: Record<Lang, { name: string; monaco: string; file: string; mime: string; starter: string; hint: ReactNode }> = {
  c: { name: 'C', monaco: 'c', file: 'main.c', mime: 'text/x-c', starter: '',
    hint: <>This is what <code>scanf</code> reads. Put each value on its own line or separate values with spaces. Leave it empty if your program needs no input.</> },
  cpp: { name: 'C++', monaco: 'cpp', file: 'main.cpp', mime: 'text/x-c++src', starter: '',
    hint: <>This is what <code>cin</code> reads. Put each value on its own line or separate values with spaces. Leave it empty if your program needs no input.</> },
  python: { name: 'Python', monaco: 'python', file: 'main.py', mime: 'text/x-python', starter: '',
    hint: <>This is what <code>input()</code> reads, one line per call. Leave it empty if your script needs no input.</> },
};

// A Java-style playground for C, C++ and Python: write code, run it, type input, see output and errors.
interface Props {
  lang: Lang; theme: 'dark' | 'light'; onRunStatus: (status: string, code?: string) => void; onLive?: (code: string, stdin: string) => void;
  onOpenTranslated: (to: QLang, code: string, stdin: string) => void; onOpenSettings: () => void;
}
export default function CodePlayground({ lang, theme, onRunStatus, onLive, onOpenTranslated, onOpenSettings }: Props) {
  const spec = { ...SPEC[lang], starter: starterFor(lang) };
  const store = `algocoach-code-${lang}`;
  const [code, setCode] = useState(() => { try { return localStorage.getItem(store) ?? spec.starter; } catch { return spec.starter; } });
  const stdinKey = `algocoach-stdin-${lang}`;
  const [stdin, setStdin] = useState(() => { try { return localStorage.getItem(stdinKey) ?? ''; } catch { return ''; } });
  useEffect(() => { try { localStorage.setItem(stdinKey, stdin); } catch { /* storage unavailable */ } }, [stdin, stdinKey]);
  useEffect(() => { onLive?.(code, stdin); }, [code, stdin]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<'input' | 'output' | 'debug' | 'ai'>('output');
  const [result, setResult] = useState<RunResult | null>(null);
  const { running, run: exec, stop } = useRun();
  const [showHistory, setShowHistory] = useState(false);
  const health = useHealth();
  const ws = useWorkspace({ lang, code, setCode, enabled: health.loaded && !health.publicMode });
  const checkpoint = useAutoCheckpoint(ws.editorKey, ws.code);
  const dbg = useDebugger(lang);
  const dbgEd = useDebugEditor(dbg, ws);
  const canDebug = health.loaded && !health.publicMode;
  const edRef = useEditorRef();
  const [aiMarks, setAiMarks] = useState<AiMarker[]>([]);
  useEffect(() => { setAiMarks([]); }, [ws.editorKey]); // review marks belong to one file

  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem(store, code); } catch { /* storage unavailable */ } }, 300); return () => clearTimeout(id); }, [code, store]);

  const run = async () => {
    if (running) return;
    setTab('output');
    const files = ws.runFiles();
    if (!files && !code.trim()) { setResult({ status: 'error', message: 'The editor is empty - write some code first.' }); return; }
    checkpoint('run');
    if (files && ws.dirty.length) void ws.saveAll();
    const r = files ? await exec(lang, '', stdin, files) : await exec(lang, code, stdin);
    setResult(r); onRunStatus(r.status, files ? files.files.map((f) => f.content).join('\n') : code);
  };

  const markers = useMemo(() => (result?.status === 'compile_error' || result?.status === 'runtime_error' ? ws.errorsFor(result.status === 'compile_error' ? result.errors : result.errors?.slice(0, 1)) : []), [result, ws.active, ws.project?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const fileName = ws.project ? ws.active.split('/').pop() || spec.file : spec.file;

  return (
    <main>
      <WorkspaceEditor ws={ws} lang={lang} theme={theme} playgroundCode={code} editorProps={{ onRun: run, errors: markers, aiMarkers: aiMarks, onEditor: edRef.onEditor, ...(canDebug ? dbgEd.editorProps : {}) }} debug={canDebug ? { bps: dbg.bps, toggle: dbg.toggleBreakpoint } : undefined} />
      <section className="side">
        <div className="actions split">
          <div className="act-main">
            <RunButton running={running} onRun={run} onStop={stop} label={ws.project ? '▶ Run project' : '▶ Run'} />
          </div>
          <div className="act-tools">
            <ToolButton icon="{ }" label="Format" onClick={() => { checkpoint('format'); ws.setCode(formatCode(ws.code, lang)); }} title="Tidy indentation and spacing (Shift+Alt+F)" />
            <TranslateButton lang={lang} code={ws.code} stdin={stdin} onOpen={onOpenTranslated} onOpenSettings={onOpenSettings} />
            <ToolButton icon="🕘" label="History" onClick={() => setShowHistory(true)} title="Checkpoints of this file: compare and restore" />
            <ToolButton icon="⬇" label="Download" onClick={() => downloadViaLink(fileName, ws.code, spec.mime)} title={`Download this file as ${fileName}`} />
            <span className="act-sep" aria-hidden="true" />
            <ToolButton icon="⌫" label="Clear output" onClick={() => setResult(null)} disabled={!result} />
            {!ws.project && <ToolButton icon="↺" label="Clear" onClick={() => { checkpoint('restore'); setCode(spec.starter); setResult(null); }} title="Go back to the starting template (Undo or 🕘 History brings your code back)" />}
            <SuggestToggle />
          </div>
        </div>
        <div className="ptabs">
          <button className={`tab ${tab === 'input' ? 'on' : ''}`} onClick={() => setTab('input')}>{stdin.trim() ? 'Input •' : 'Input'}</button>
          <button className={`tab ${tab === 'output' ? 'on' : ''}`} onClick={() => setTab('output')}>Output</button>
          {canDebug && <button className={`tab ${tab === 'debug' ? 'on' : ''}`} onClick={() => setTab('debug')}>{dbg.active ? 'Debug •' : 'Debug'}</button>}
          <button className={`tab ${tab === 'ai' ? 'on' : ''}`} onClick={() => setTab('ai')} title="Ask about your code, review, tests, complexity (your Gemini key)">✨ AI</button>
        </div>
        {tab === 'input'
          ? <InputPanel value={stdin} onChange={setStdin} hint={spec.hint} onRun={run} />
          : tab === 'debug' ? <DebugPanel dbg={dbg} lang={lang} program={dbgEd.program} stdin={stdin} onOpenLocation={dbgEd.openLocation} onReveal={edRef.reveal} />
          : tab === 'ai' ? <AiPanel lang={lang} code={ws.code} file={fileName} files={ws.runFiles()?.files} stdin={stdin} theme={theme} monacoLang={ws.monacoLang} showComplexity
              getSelection={edRef.getSelection} onApply={(c) => { checkpoint('ai'); ws.setCode(c); }} onNewFile={ws.project ? (n, c) => ws.createFile(n, c) : undefined}
              onReveal={edRef.reveal} onMarkers={setAiMarks} onOpenSettings={onOpenSettings}
              runInputs={(inputs) => { const f = ws.runFiles(); return runCases(lang, f ? '' : ws.code, inputs, f ?? {}); }} />
          : <OutputPanel result={result} running={running}
              extra={result ? <ErrorCoach key={`${result.status}|${result.stderr}|${ws.code.length}`} code={ws.code} result={result} language={lang} theme={theme} onReveal={edRef.reveal} onApply={(c) => { checkpoint('ai'); ws.setCode(c); }}
                related={ws.project ? (file, line) => <IntelRelated project={ws.project?.name} file={file ?? ws.active} line={line} onOpen={(f, l) => { ws.openFile(f); if (l) setTimeout(() => edRef.reveal(l), 80); }} /> : undefined} /> : null} />}
      </section>
      {showHistory && <CodeHistory storeKey={ws.editorKey} code={ws.code} language={ws.monacoLang} theme={theme} title={ws.project ? `${ws.project.name}/${ws.active}` : `${spec.name} playground`}
        onRestore={(c) => ws.setCode(c)} onClose={() => setShowHistory(false)} />}
    </main>
  );
}
