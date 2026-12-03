import { useState } from 'react';
import CodeEditor from './CodeEditor';
import OutputPanel from './OutputPanel';
import InputPanel from './InputPanel';
import TestsPanel from './TestsPanel';
import ErrorCoach from './ErrorCoach';
import CodeBlock from './CodeBlock';
import { analyzeCode, finalizeScore, gradeCode, runCases } from '../services/api';
import { useEffect, useRef } from 'react';
import { useRun } from '../hooks/useRun';
import RunButton from './RunButton';
import { normalizeCode } from '../utils/formatJava';
import { LANGS, type QLang } from '../utils/languages';
import type { RunResult } from '../types/run';
import type { FinalScore, GradeResult } from '../types/practice';
import type { PracticeProblem } from '../types/question';
import { DIFF_ICON } from '../types/question';

interface Props {
  lang: QLang; theme: 'dark' | 'light'; problem: PracticeProblem;
  onRunStatus: (status: string, code?: string) => void; onSolved: (key: string, concepts: string[]) => void; onScore: (score: number) => void; onOpenProgress: () => void;
  onPrint: (withSolution: boolean) => void; onGetSolution: (statement: string) => void; onBack: () => void;
  // Mock interviews and daily challenges report how it went (tests passed, time used, hints, solution peeked).
  onFinish?: (r: { passed: number; total: number; seconds: number; hints: number; peeked: boolean; code: string; timedOut: boolean }) => void;
  extraPanel?: React.ReactNode; // shown under the tests (e.g. interview feedback)
}

export default function PracticeView({ lang, theme, problem, onRunStatus, onSolved, onScore, onOpenProgress, onPrint, onGetSolution, onBack, onFinish, extraPanel }: Props) {
  const [code, setCode] = useState(normalizeCode(problem.starterCode, lang));
  const [result, setResult] = useState<RunResult | null>(null);
  const { running, run: exec, stop } = useRun();
  const [hints, setHints] = useState(0);
  const [showSol, setShowSol] = useState(false);
  const [stdin, setStdin] = useState(problem.sampleInput ?? '');
  const [tab, setTab] = useState<'input' | 'output' | 'tests'>('output');
  const [grade, setGrade] = useState<GradeResult | null>(null);
  const [grading, setGrading] = useState(false);
  const [gErr, setGErr] = useState('');
  const [final, setFinal] = useState<FinalScore | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const local = Boolean(problem.localTests?.length);
  const gradable = local || (problem.testCount ?? 0) >= 3;
  // Mock interview countdown
  const started = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  const [finished, setFinished] = useState(false);
  const limitMs = (problem.timeLimitMin ?? 0) * 60_000;
  const left = limitMs ? Math.max(0, limitMs - (now - started.current)) : 0;
  useEffect(() => { if (!limitMs || finished) return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [limitMs, finished]);
  const codeRef = useRef(code); codeRef.current = code;
  useEffect(() => { if (limitMs && left === 0 && !finished) void submit(true); }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

  const run = async () => {
    if (running) return;
    setTab('output');
    if (!code.trim()) return setResult({ status: 'error', message: 'The editor is empty - write some Java first.' });
    const r = await exec(lang, code, stdin); setResult(r); onRunStatus(r.status, code);
  };

  // Built-in problems: run the verified tests here (the first ones are shown, the rest stay hidden in the results).
  const gradeLocal = async (src: string): Promise<GradeResult | string> => {
    const tests = problem.localTests ?? [];
    const r = await runCases(lang, src, tests.map((t) => t.input));
    if (r.status === 'compile_error') return { attemptId: '', passed: 0, total: tests.length, correctness: 0, results: [], compileError: { errors: r.errors ?? [], stderr: r.stderr } };
    if (r.status !== 'ok') return r.status === 'unavailable' ? 'This language can\'t run on this computer yet.' : (r.message || 'The tests could not run.');
    const norm = (x: string) => x.replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trim();
    const shown = Math.min(2, tests.length);
    const results = r.results.map((x, i) => ({ n: i + 1, visible: i < shown, passed: x.status === 'ok' && norm(x.stdout) === norm(tests[i].output), status: x.status, timeMs: x.timeMs,
      ...(i < shown ? { input: tests[i].input, expected: tests[i].output, actual: (x.stdout || x.stderr).slice(0, 500) } : {}) }));
    const passed = results.filter((x) => x.passed).length;
    return { attemptId: '', passed, total: results.length, correctness: Math.round((70 * passed) / results.length), results };
  };
  const submit = async (timeUp = false) => {
    if (grading || finished) return;
    setTab('tests'); setGErr(''); setFinal(null); setGrade(null);
    if (!gradable) return;
    const src = codeRef.current;
    if (!src.trim() && !timeUp) { setGErr('The editor is empty - write some code first.'); return; }
    setGrading(true);
    const r = local ? await gradeLocal(src) : await gradeCode(problem.statement, src);
    setGrading(false);
    if (typeof r === 'string') { setGErr(r); return; }
    if ('ok' in r && !r.ok) { setGErr(r.message); return; }
    const g = r as GradeResult;
    setGrade(g);
    const solved = !g.compileError && g.passed === g.total;
    if (solved) onSolved(problem.key ?? problem.statement, problem.concepts);
    if (onFinish) {
      if (problem.source === 'mock') setFinished(true); // an interview answer is final
      onFinish({ passed: g.compileError ? 0 : g.passed, total: g.total, seconds: Math.round((Date.now() - started.current) / 1000), hints, peeked: showSol, code: src, timedOut: timeUp });
    }
  };

  const finalize = async () => {
    if (!grade || finalizing) return;
    setFinalizing(true); setGErr('');
    const a = await analyzeCode(code);
    if (!a.ok) { setGErr(a.message); setFinalizing(false); return; }
    const q = a.analysis.codeQuality?.score ?? a.analysis.efficiency.score;
    if (local) { // same formula as the server: 70 correctness + 15 efficiency + 15 quality, scaled by the share of tests passed
      const ratio = grade.total ? grade.passed / grade.total : 0;
      const eff = Math.round(0.15 * a.analysis.efficiency.score * ratio); const qual = Math.round(0.15 * q * ratio);
      setFinalizing(false);
      setFinal({ score: grade.correctness + eff + qual, correctness: grade.correctness, efficiency: eff, quality: qual, time: a.analysis.timeComplexity.notation, space: a.analysis.spaceComplexity.notation, effVerdict: a.analysis.efficiency.verdict, qualityVerdict: a.analysis.codeQuality?.verdict ?? '' });
      onScore(grade.correctness + eff + qual);
      return;
    }
    const s = await finalizeScore(problem.statement, grade.attemptId, a.analysis.efficiency.score, q);
    setFinalizing(false);
    if (!s.ok) { setGErr(s.message); return; }
    setFinal({ score: s.score, correctness: s.correctness, efficiency: s.efficiency, quality: s.quality, time: a.analysis.timeComplexity.notation, space: a.analysis.spaceComplexity.notation,
      effVerdict: a.analysis.efficiency.verdict, qualityVerdict: a.analysis.codeQuality?.verdict ?? '' });
    onScore(s.score);
  };

  const allHints = problem.hints ?? [];
  const tabBtn = (t: 'input' | 'output' | 'tests', text: string) => <button className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{text}</button>;

  return (
    <div className="practice">
      <section className="problem">
        <button onClick={onBack}>{problem.source === 'mock' ? '← Leave the interview' : problem.source ? '← Back' : '← Back to question'}</button>
        {limitMs > 0 && <div className={`mock-timer ${left < 60_000 && !finished ? 'low' : ''}`} role="timer" aria-live="off">{finished ? '⏱ Interview finished' : `⏱ ${mmss(left)} left`}</div>}
        <h2>{DIFF_ICON[problem.difficulty]} {problem.title}</h2>
        <div>{problem.concepts.map((c) => <span className="chip" key={c}>{c}</span>)}</div>
        <p style={{ whiteSpace: 'pre-wrap' }}>{problem.statement}</p>
        {problem.examples?.map((e, i) => <div key={i}><b>Example {i + 1}</b><pre>Input: {e.input}{'\n'}Output: {e.output}</pre></div>)}
        <p className="muted">Use <b>Run</b> to try your code with your own input, and <b>Submit</b> to grade it against all tests{gradable ? '' : ' (not available for this question yet)'}.{local ? ` ${problem.localTests!.length} tests: the first ${Math.min(2, problem.localTests!.length)} are shown, the rest are hidden.` : ''}</p>
        {allHints.slice(0, hints).map((h, i) => <div className="hint" key={i}>💡 {h}</div>)}
        <div className="row">
          {hints < allHints.length && <button onClick={() => setHints(hints + 1)}>Hint ({hints}/{allHints.length})</button>}
          <button onClick={() => onPrint(false)}>🖨 Print</button>
          {problem.solution
            ? <button onClick={() => setShowSol(!showSol)}>{showSol ? 'Hide solution' : 'Reveal solution'}</button>
            : problem.source !== 'mock' && <button onClick={() => onGetSolution(problem.statement)}>Generate solution</button>}
        </div>
        {showSol && problem.solution && <><CodeBlock code={problem.solution.code} /><p>{problem.solution.explanation}</p></>}
      </section>
      <section className="work">
        <div className="editor"><CodeEditor language={LANGS[lang].monaco} theme={theme} value={code} onChange={setCode} onRun={run} errors={result?.status === 'compile_error' ? result.errors ?? [] : []} /></div>
        <div className="actions">
          <RunButton primary={false} running={running} onRun={run} onStop={stop} />
          <button className="primary" onClick={() => void submit()} disabled={grading || finished}>{grading ? 'Grading…' : problem.source === 'mock' ? '✅ Submit answer' : '✅ Submit'}</button>
          <button onClick={() => { setCode(normalizeCode(problem.starterCode, lang)); setResult(null); }}>Reset</button>
        </div>
        <div className="ptabs">{tabBtn('input', stdin.trim() ? 'Input •' : 'Input')}{tabBtn('output', 'Output')}{tabBtn('tests', grade ? `Tests ${grade.passed}/${grade.total}` : 'Tests')}</div>
        <div className="outwrap">
          {tab === 'input' && <InputPanel value={stdin} onChange={setStdin} examples={problem.examples} lang={lang} onRun={run} />}
          {tab === 'output' && <OutputPanel result={result} running={running}
            extra={result ? <ErrorCoach key={`${result.status}|${result.stderr}|${code.length}`} code={code} result={result} language={lang} /> : null} />}
          {tab === 'tests' && <TestsPanel gradable={gradable} grading={grading} grade={grade} error={gErr} final={final} finalizing={finalizing} onFinalize={finalize} onOpenProgress={onOpenProgress} />}
          {tab === 'tests' && extraPanel}
        </div>
      </section>
    </div>
  );
}
