import { useState, type ReactNode } from 'react';
import { coachError } from '../services/api';
import type { Coach } from '../types/practice';
import type { RunResult } from '../types/run';
import CodeBlock from './CodeBlock';
import Modal from './Modal';
import DiffView from './DiffView';
import { classifyError } from '../utils/errorKinds';

const MONACO: Record<string, string> = { java: 'java', python: 'python', c: 'c', cpp: 'cpp', js: 'javascript' };

// Progressive help: understand the error first, then a small hint, a stronger hint, and only then the fix.
// The error type, its exact place and the idea behind it are worked out offline; the AI explanation is one request.
export default function ErrorCoach({ code, result, language = 'java', onApply, onReveal, theme = 'dark', related }: {
  code: string; result: RunResult; language?: string;
  onApply?: (code: string) => void; // apply the fix (after you reviewed the diff)
  onReveal?: (line: number) => void; // jump to the line in the editor
  theme?: 'dark' | 'light';
  related?: (file: string | undefined, line: number) => ReactNode; // project context (Project Intelligence)
}) {
  const [coach, setCoach] = useState<Coach | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [step, setStep] = useState(0); // 1 explanation, 2 hint, 3 stronger hint, 4 fix
  const [reviewFix, setReviewFix] = useState(false);
  const info = classifyError(result);

  const explain = async () => {
    setLoading(true); setErr('');
    const r = await coachError(code, result.stderr ?? result.message ?? '', result.status, language);
    setLoading(false);
    if (!r.ok) { setErr(r.message + (['quota', 'invalid_key', 'no_key', 'model'].includes(r.code ?? '') ? ' Open Settings → API key.' : '')); return; }
    setCoach(r.coach); setStep(1);
  };

  const where = info && (
    <div className="coach-kind">
      <span className={`chip ${info.kind === 'Syntax error' || info.kind === 'Compile error' ? '' : 'chip-bad'}`}>{info.kind}</span>
      {info.name && <b className="coach-name">{info.name}</b>}
      {info.line && <>{' '}<button className="linkbtn" onClick={() => onReveal?.(info.line!)} disabled={!onReveal} title="Show this line in the editor">{info.file ? `${info.file}, ` : ''}line {info.line}</button></>}
      {info.concept && <p className="muted small coach-concept">📘 {info.concept}</p>}
      {info.line && related?.(info.file, info.line)}
    </div>
  );

  if (!coach) return (
    <div className="coach">
      {where}
      <button className="primary" onClick={explain} disabled={loading}>{loading ? 'Thinking…' : '🧑‍🏫 Explain this error'}</button>
      <span className="muted"> One AI request. Hints come step by step.</span>
      {loading && <><div className="skel w80" /><div className="skel w60" /></>}
      {err && <div className="err">{err}</div>}
    </div>
  );
  return (
    <div className="coach rise">
      {where}
      <h4>What happened</h4><p>{coach.what}</p>
      <h4>Why</h4><p>{coach.why}</p>
      {step >= 2 && <div className="hint">💡 {coach.hint1}</div>}
      {step >= 3 && <div className="hint">🔎 {coach.hint2}</div>}
      {step >= 4 && <><h4>The fix</h4><p>{coach.fix.explanation}</p><CodeBlock code={coach.fix.code} />
        {onApply && coach.fix.code.trim() && <div className="row"><button className="primary" onClick={() => setReviewFix(true)}>👀 Review the fix as a change</button></div>}</>}
      <div className="row">
        {step < 4 && <button className="primary" onClick={() => setStep(step + 1)}>{step === 1 ? '💡 Give me a hint' : step === 2 ? '🔎 Stronger hint' : 'Reveal the fix'}</button>}
        {step < 4 && <span className="muted">Try fixing it yourself first, then press Run again.</span>}
      </div>
      {reviewFix && onApply && (
        <Modal title="Review the suggested fix" onClose={() => setReviewFix(false)} wide="x">
          <p className="muted small">Red = removed, green = added. Your code only changes when you press Apply (🕘 History keeps the current version).</p>
          <DiffView original={code} modified={coach.fix.code} language={MONACO[language] ?? 'plaintext'} theme={theme} labels={['your code now', 'suggested fix (AI)']} height="56vh" />
          <div className="row"><button className="primary" onClick={() => { onApply(coach.fix.code); setReviewFix(false); }}>✓ Apply the fix</button><button onClick={() => setReviewFix(false)}>Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}
