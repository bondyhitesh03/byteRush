import { useEffect, useMemo, useState } from 'react';
import WorkspaceEditor from './WorkspaceEditor';
import CodeHistory, { useAutoCheckpoint } from './CodeHistory';
import { useWorkspace } from '../hooks/useWorkspace';
import { useHealth } from '../hooks/useHealth';
import DebugPanel from './DebugPanel';
import AiPanel from './AiPanel';
import type { AiMarker } from './CodeEditor';
import { useEditorRef } from '../hooks/useEditorRef';
import { runCases } from '../services/api';
import { useDebugger, useDebugEditor } from '../hooks/useDebugger';
import { useRun } from '../hooks/useRun';
import SuggestToggle from './SuggestToggle';
import TranslateButton from './TranslateButton';
import { formatCode } from '../utils/formatCode';
import type { QLang } from '../utils/languages';
import InputPanel from './InputPanel';
import ConsolePanel from './ConsolePanel';
import { runJs, type ConsoleEntry, type JsResult } from '../utils/jsRunner';
import { downloadViaLink } from '../utils/download';
import { runLimit } from '../services/api';
import RunButton from './RunButton';
import { useRef } from 'react';

const LS = 'algocoach-js-code';
const STARTER = `// Write your code here
// Tip: console.log() shows output in the console. Use input() to read a line from the Input tab.

`;
const read = (): string => { try { return localStorage.getItem(LS) ?? STARTER; } catch { return STARTER; } };
const NO_ERRORS: { line: number; message: string }[] = [];

interface Props {
  theme: 'dark' | 'light'; onRunStatus: (status: string, code?: string) => void; onLive?: (code: string, stdin: string) => void;
  onOpenTranslated: (to: QLang, code: string, stdin: string) => void; onOpenSettings: () => void;
}
export default function JsPlayground({ theme, onRunStatus, onLive, onOpenTranslated, onOpenSettings }: Props) {
  const [code, setCode] = useState(read);
  const [stdin, setStdin] = useState(() => { try { return localStorage.getItem('algocoach-stdin-js') ?? ''; } catch { return ''; } });
  useEffect(() => { try { localStorage.setItem('algocoach-stdin-js', stdin); } catch { /* storage unavailable */ } }, [stdin]);
  useEffect(() => { onLive?.(code, stdin); }, [code, stdin]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<'input' | 'console' | 'debug' | 'ai'>('console');
  const [result, setResult] = useState<(JsResult & { limit?: number }) | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem(LS, code); } catch { /* storage unavailable */ } }, 300); return () => clearTimeout(id); }, [code]);

  const abort = useRef<AbortController | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const health = useHealth();
  const ws = useWorkspace({ lang: 'js', code, setCode, enabled: health.loaded && !health.publicMode });
  const checkpoint = useAutoCheckpoint(ws.editorKey, ws.code);
  const dbg = useDebugger('js');
  const dbgEd = useDebugEditor(dbg, ws);
  const canDebug = health.loaded && !health.publicMode;
  const edRef = useEditorRef();
  const [aiMarks, setAiMarks] = useState<AiMarker[]>([]);
  useEffect(() => { setAiMarks([]); }, [ws.editorKey]);
  const server = useRun(); // projects run on the computer's Node.js (they need require() between files)
  const run = async () => {
    if (running || server.running) return;
    setTab('console');
    const files = ws.runFiles();
    checkpoint('run');
    if (files) {
      if (ws.dirty.length) void ws.saveAll();
      const r = await server.run('js', '', stdin, files);
      const entries: ConsoleEntry[] = (r.stdout ?? '').replace(/\n$/, '').split('\n').filter((l, i, a) => l || i < a.length - 1).map((text) => ({ level: 'log' as const, text }));
      const errText = r.status === 'ok' ? '' : (r.status === 'compile_error' ? r.stderr : r.stderr || r.message) ?? '';
      const line = r.errors?.[0]?.line;
      setResult({ entries: r.stdout ? entries : [], error: r.status === 'ok' || r.status === 'cancelled' || r.status === 'timeout' ? null : { message: errText.trim() || 'The program failed.', line }, timedOut: r.status === 'timeout', stopped: r.status === 'cancelled', ms: r.timeMs ?? 0, limit: runLimit() });
      if (r.status !== 'cancelled') onRunStatus(r.status === 'ok' ? 'ok' : r.status === 'timeout' ? 'timeout' : 'runtime_error', files.files.map((f) => f.content).join('\n'));
      return;
    }
    if (!code.trim()) { setResult({ entries: [], error: { message: 'The editor is empty - write some JavaScript first.' }, timedOut: false, ms: 0 }); return; }
    setRunning(true);
    abort.current = new AbortController();
    const limit = runLimit();
    const r = await runJs(code, stdin, limit * 1000, abort.current.signal);
    abort.current = null;
    setResult({ ...r, limit }); setRunning(false);
    if (!r.stopped) onRunStatus(r.timedOut ? 'timeout' : r.error ? 'runtime_error' : 'ok', code);
  };
  const stop = () => { abort.current?.abort(); server.stop(); };
  const busy = running || server.running;

  const markers = useMemo(() => (result?.error?.line && (!ws.project || ws.active === ws.project.main) ? [{ line: result.error.line, message: result.error.message }] : NO_ERRORS), [result, ws.active, ws.project]);
  const entries: ConsoleEntry[] = result ? [...result.entries, ...(result.error ? [{ level: 'error' as const, text: result.error.message + (result.error.line ? `  (line ${result.error.line})` : '') }] : [])] : [];
  const footer = busy ? <div className="cfoot muted pulse">Running… <small>Press <b>■ Stop</b> to end it.</small></div>
    : result ? (result.stopped ? <div className="cfoot warn">■ Stopped. You pressed Stop before the program finished.</div>
      : result.timedOut ? <div className="cfoot warn">⏱ Stopped after {result.limit ?? 5} seconds (the time limit). A loop or timer (setInterval) was still running.</div>
      : result.error ? <div className="cfoot bad">✗ Finished with an error · {result.ms} ms</div> : <div className="cfoot ok">✓ Finished · {result.ms} ms</div>) : null;

  return (
    <main>
      <WorkspaceEditor ws={ws} lang="js" theme={theme} playgroundCode={code} editorProps={{ onRun: run, errors: markers, aiMarkers: aiMarks, onEditor: edRef.onEditor, ...(canDebug ? dbgEd.editorProps : {}) }} />
      <section className="side">
        <div className="actions split">
          <div className="act-main">
            <RunButton running={busy} onRun={run} onStop={stop} label={ws.project ? '▶ Run project' : '▶ Run'} />
          </div>
          <div className="act-tools">
            {!health.publicMode && <button className={ws.explorer ? 'on' : ''} onClick={() => ws.setExplorer(!ws.explorer)} title="Projects with several files (run with Node.js)" aria-pressed={ws.explorer}>📁 Files</button>}
            <button onClick={() => { checkpoint('format'); ws.setCode(formatCode(ws.code, 'js')); }} title="Tidy indentation and spacing (Shift+Alt+F)">Format</button>
            <TranslateButton lang="js" code={ws.code} stdin={stdin} onOpen={onOpenTranslated} onOpenSettings={onOpenSettings} />
            <button onClick={() => setShowHistory(true)} title="Checkpoints of this file: compare and restore">🕘 History</button>
            <button onClick={() => downloadViaLink(ws.project ? ws.active.split('/').pop() || 'script.js' : 'script.js', ws.code, 'text/javascript')} title="Download this file">Download</button>
            <span className="act-sep" aria-hidden="true" />
            <button onClick={() => setResult(null)}>Clear output</button>
            {!ws.project && <button onClick={() => { checkpoint('restore'); setCode(STARTER); setResult(null); }} title="Go back to the starting template (Undo or 🕘 History brings your code back)">Clear</button>}
            <SuggestToggle />
          </div>
        </div>
        <div className="ptabs">
          <button className={`tab ${tab === 'input' ? 'on' : ''}`} onClick={() => setTab('input')}>{stdin.trim() ? 'Input •' : 'Input'}</button>
          <button className={`tab ${tab === 'console' ? 'on' : ''}`} onClick={() => setTab('console')}>Console</button>
          {canDebug && <button className={`tab ${tab === 'debug' ? 'on' : ''}`} onClick={() => setTab('debug')}>{dbg.active ? 'Debug •' : 'Debug'}</button>}
          <button className={`tab ${tab === 'ai' ? 'on' : ''}`} onClick={() => setTab('ai')} title="Ask about your code, review, tests, complexity (your Gemini key)">✨ AI</button>
        </div>
        {tab === 'debug' ? <DebugPanel dbg={dbg} lang="js" program={dbgEd.program} stdin={stdin} onOpenLocation={dbgEd.openLocation} onReveal={edRef.reveal} />
          : tab === 'ai' ? <AiPanel lang="js" code={ws.code} file={ws.project ? ws.active : 'script.js'} files={ws.runFiles()?.files} stdin={stdin} theme={theme} monacoLang={ws.monacoLang} showComplexity
              getSelection={edRef.getSelection} onApply={(c) => { checkpoint('ai'); ws.setCode(c); }} onNewFile={ws.project ? (n, c) => ws.createFile(n, c) : undefined}
              onReveal={edRef.reveal} onMarkers={setAiMarks} onOpenSettings={onOpenSettings}
              runInputs={(inputs) => { const f = ws.runFiles(); return runCases('js', f ? '' : ws.code, inputs, f ?? {}); }} />
          : tab === 'input'
          ? <InputPanel value={stdin} onChange={setStdin} onRun={run} title="INPUT FOR YOUR PROGRAM"
              hint={<>Read what you type here with <code>input()</code> (one line per call, or <code>null</code> when there are no more lines). <code>inputAll()</code> gives everything at once.</>} />
          : <ConsolePanel entries={entries} footer={footer} emptyText="Press Run (Ctrl/⌘ + Enter) to see your console output here." />}
      </section>
      {showHistory && <CodeHistory storeKey={ws.editorKey} code={ws.code} language={ws.monacoLang} theme={theme} title={ws.project ? `${ws.project.name}/${ws.active}` : 'JavaScript playground'}
        onRestore={(c) => ws.setCode(c)} onClose={() => setShowHistory(false)} />}
    </main>
  );
}
