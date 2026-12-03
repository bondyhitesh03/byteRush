import { useState } from 'react';
import Markdown from './Markdown';
import { askAi } from '../services/api';
import type { PracticeProblem } from '../types/question';
import type { QLang } from '../utils/languages';

export interface MockResult { passed: number; total: number; seconds: number; hints: number; peeked: boolean; code: string; timedOut: boolean; problem: PracticeProblem }
const mmss = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;

// After a mock interview: the facts (tests, time, hints) offline, plus an optional AI interviewer review (one request).
export default function MockFeedback({ result: r, lang, onOpenSettings }: { result: MockResult; lang: QLang; onOpenSettings: () => void }) {
  const [ai, setAi] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<{ m: string; c?: string } | null>(null);
  const review = async () => {
    setBusy(true); setErr(null);
    const q = `Act as a friendly technical interviewer. The candidate had ${r.problem.timeLimitMin} minutes for "${r.problem.title}" and used ${mmss(r.seconds)}${r.timedOut ? ' (time ran out)' : ''}; ${r.passed}/${r.total} hidden tests passed; ${r.hints} hints used${r.peeked ? '; they looked at the solution' : ''}. Give feedback on: approach and correctness, time/space complexity (as an estimate), edge cases, code quality and readability, and 2-3 concrete things to practise next. Problem:\n${r.problem.statement}`;
    const res = await askAi({ mode: 'question', code: r.code, question: q, language: lang });
    setBusy(false);
    if (!res.ok) { setErr({ m: res.message, c: res.code }); return; }
    setAi(res.answer);
  };
  return (
    <div className="out">
      <div className="label">INTERVIEW SUMMARY</div>
      <div className="sgrid">
        <div className="scard"><b>{r.passed}/{r.total}</b><small>hidden tests passed</small></div>
        <div className="scard"><b>{mmss(r.seconds)}</b><small>of {r.problem.timeLimitMin} minutes{r.timedOut ? ' · time ran out' : ''}</small></div>
        <div className="scard"><b>{r.hints}</b><small>hints used{r.peeked ? ' · solution viewed' : ''}</small></div>
      </div>
      {!ai && <div className="row"><button className="primary" onClick={() => void review()} disabled={busy}>{busy ? 'Reviewing…' : '🧑‍💼 Interviewer feedback (1 AI request)'}</button></div>}
      {err && <div className="err">{err.m} {['quota', 'invalid_key', 'no_key', 'model'].includes(err.c ?? '') && <button className="linkbtn" onClick={onOpenSettings}>Open Settings</button>}</div>}
      {ai && <Markdown text={ai} lang={lang} />}
    </div>
  );
}
