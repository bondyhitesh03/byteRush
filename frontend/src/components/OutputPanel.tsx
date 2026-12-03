import { useContext, type ReactNode } from 'react';
import type { RunResult } from '../types/run';
import { DAILY_GOAL } from '../utils/progress';
import { LangContext } from '../utils/LangContext';

// "Your program wanted input" hints, per language (each language reports running out of input differently).
const NEEDS_INPUT: { re: RegExp; lang?: string }[] = [
  { re: /NoSuchElementException|InputMismatchException/ }, // Java Scanner
  { re: /EOFError: EOF when reading a line/ }, // Python input()
  { re: /Cannot read propert(y|ies) of null|null is not an object/, lang: 'js' }, // input() returned null
];
const needsInput = (stderr: string, lang: string) => NEEDS_INPUT.some((h) => (!h.lang || h.lang === lang) && h.re.test(stderr));

export default function OutputPanel({ result, running, dayXp, extra }: { result: RunResult | null; running: boolean; dayXp?: number; extra?: ReactNode }) {
  const failed = !running && result !== null && ['compile_error', 'runtime_error', 'timeout'].includes(result.status);
  return <div className="outcol"><OutputBody result={result} running={running} dayXp={dayXp} />{failed && extra}</div>;
}

function OutputBody({ result, running, dayXp }: { result: RunResult | null; running: boolean; dayXp?: number }) {
  const lang = useContext(LangContext);
  if (running) return <div className="out muted pulse">Compiling and running in the sandbox… <small>Press <b>■ Stop</b> to end it.</small></div>;
  if (!result) return (
    <div className="out empty"><div className="big">▶</div>
      <p>Press <b>Run</b> <kbd>Ctrl/⌘ + Enter</kbd> to see your output here.</p>
      {dayXp !== undefined && <div className="goal"><div className="goalbar"><span style={{ width: `${Math.min(100, (dayXp / DAILY_GOAL) * 100)}%` }} /></div>
        <small>{dayXp >= DAILY_GOAL ? 'Daily goal complete ✓' : `Daily goal: ${dayXp} / ${DAILY_GOAL} XP`}</small></div>}
    </div>);
  const t = result.timeMs != null ? `${result.timeMs} ms` : '';
  switch (result.status) {
    case 'ok':
      return <div className="out"><div className="label">OUTPUT</div>
        <pre>{result.stdout || '(no output)'}</pre>
        {result.truncated && <div className="warn">Output truncated at 64 KB.</div>}
        <div className="ok">✓ Executed successfully · {t} <span className="muted">(includes start-up time)</span></div></div>;
    case 'compile_error':
      return <div className="out"><div className="label bad">COMPILATION ERROR</div>
        <p>Your code couldn't compile yet. Let's figure out why.</p>
        {result.errors?.map((e, i) => <div key={i} className="err">{e.file ? <b>{e.file} · </b> : null}Line {e.line}{e.column ? `:${e.column}` : ''}: {e.message}</div>)}
        <pre className="bad">{result.stderr}</pre></div>;
    case 'runtime_error':
      return <div className="out"><div className="label bad">RUNTIME ERROR</div>
        {result.stdout && <pre>{result.stdout}</pre>}<pre className="bad">{result.stderr}</pre>
        {result.exitCode != null && result.exitCode !== 0 && !/crashed/.test(result.stderr ?? '') && <div className="muted small">Exit code {result.exitCode}</div>}
        {needsInput(result.stderr ?? '', lang) && <div className="hint">💡 Your program is waiting for input. Add it in the <b>Input</b> tab, then run again.</div>}</div>;
    case 'cancelled':
      return <div className="out"><div className="label warn">STOPPED</div>
        {result.stdout && <pre>{result.stdout}</pre>}<p className="muted">{result.stderr}</p></div>;
    case 'timeout':
      return <div className="out"><div className="label bad">TIME LIMIT EXCEEDED</div>
        {result.stdout && <pre>{result.stdout}</pre>}<p className="bad">{result.stderr}</p></div>;
    default:
      return <div className="out"><div className="label bad">{result.status === 'unavailable' ? 'RUNNER UNAVAILABLE' : 'ERROR'}</div>
        <p className="bad">{result.message}</p>
        {result.status === 'unavailable' && <p className="muted">Running code needs the language's free tools on this computer (or Docker). Everything else in ByteRush still works.</p>}</div>;
  }
}
