import { useEffect, useMemo, useState } from 'react';
import CodeEditor from './CodeEditor';
import SuggestToggle from './SuggestToggle';
import TranslateButton from './TranslateButton';
import { formatCode } from '../utils/formatCode';
import type { QLang } from '../utils/languages';
import InputPanel from './InputPanel';
import ConsolePanel from './ConsolePanel';
import { runJs, type ConsoleEntry, type JsResult } from '../utils/jsRunner';
import { downloadViaLink } from '../utils/download';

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
  const [tab, setTab] = useState<'input' | 'console'>('console');
  const [result, setResult] = useState<JsResult | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem(LS, code); } catch { /* storage unavailable */ } }, 300); return () => clearTimeout(id); }, [code]);

  const run = async () => {
    if (running) return;
    setTab('console');
    if (!code.trim()) { setResult({ entries: [], error: { message: 'The editor is empty - write some JavaScript first.' }, timedOut: false, ms: 0 }); return; }
    setRunning(true);
    const r = await runJs(code, stdin);
    setResult(r); setRunning(false);
    onRunStatus(r.timedOut ? 'timeout' : r.error ? 'runtime_error' : 'ok', code);
  };

  const markers = useMemo(() => (result?.error?.line ? [{ line: result.error.line, message: result.error.message }] : NO_ERRORS), [result]);
  const entries: ConsoleEntry[] = result ? [...result.entries, ...(result.error ? [{ level: 'error' as const, text: result.error.message + (result.error.line ? `  (line ${result.error.line})` : '') }] : [])] : [];
  const footer = running ? <div className="cfoot muted pulse">Running…</div>
    : result ? (result.timedOut ? <div className="cfoot warn">⏱ Stopped after 5 seconds. A loop or timer (setInterval) was still running.</div>
      : result.error ? <div className="cfoot bad">✗ Finished with an error · {result.ms} ms</div> : <div className="cfoot ok">✓ Finished · {result.ms} ms</div>) : null;

  return (
    <main>
      <section className="editor"><CodeEditor language="javascript" theme={theme} value={code} onChange={setCode} onRun={run} errors={markers} /></section>
      <section className="side">
        <div className="actions split">
          <div className="act-main">
            <button className="primary" onClick={run} disabled={running}>{running ? 'Running…' : '▶ Run'}</button>
          </div>
          <div className="act-tools">
            <button onClick={() => setCode(formatCode(code, 'js'))} title="Tidy indentation and spacing (Shift+Alt+F)">Format</button>
            <TranslateButton lang="js" code={code} stdin={stdin} onOpen={onOpenTranslated} onOpenSettings={onOpenSettings} />
            <button onClick={() => downloadViaLink('script.js', code, 'text/javascript')} title="Download your code as script.js">Download</button>
            <span className="act-sep" aria-hidden="true" />
            <button onClick={() => setResult(null)}>Clear output</button>
            <button onClick={() => { setCode(STARTER); setResult(null); }} title="Go back to the starting template (Undo brings your code back)">Clear</button>
            <SuggestToggle />
          </div>
        </div>
        <div className="ptabs">
          <button className={`tab ${tab === 'input' ? 'on' : ''}`} onClick={() => setTab('input')}>{stdin.trim() ? 'Input •' : 'Input'}</button>
          <button className={`tab ${tab === 'console' ? 'on' : ''}`} onClick={() => setTab('console')}>Console</button>
        </div>
        {tab === 'input'
          ? <InputPanel value={stdin} onChange={setStdin} onRun={run} title="INPUT FOR YOUR PROGRAM"
              hint={<>Read what you type here with <code>input()</code> (one line per call, or <code>null</code> when there are no more lines). <code>inputAll()</code> gives everything at once.</>} />
          : <ConsolePanel entries={entries} footer={footer} emptyText="Press Run (Ctrl/⌘ + Enter) to see your console output here." />}
      </section>
    </main>
  );
}
