import { useRef, useState } from 'react';
import Markdown from './Markdown';
import Modal from './Modal';
import DiffView, { diffStats } from './DiffView';
import AnalysisPanel from './AnalysisPanel';
import type { AiMarker } from './CodeEditor';
import { analyzeCode, askAi, generateTests, reviewCode, type AskMode, type CasesResult, type GenTest, type ReviewComment } from '../services/api';
import { LANGS, type QLang } from '../utils/languages';
import type { ProjectFile } from '../types/run';
import type { Analysis } from '../types/analysis';

interface Props {
  lang: QLang; code: string; file: string; files?: ProjectFile[]; stdin: string; theme: 'dark' | 'light'; monacoLang: string;
  getSelection: () => string;
  onApply: (code: string) => void; // replace the file on screen (always after you reviewed the diff)
  onNewFile?: (name: string, code: string) => Promise<boolean>; // projects: add a new file
  onReveal: (line: number) => void;
  onMarkers: (m: AiMarker[]) => void;
  runInputs: (inputs: string[]) => Promise<CasesResult>;
  onOpenSettings: () => void;
  showComplexity?: boolean;
}
type Msg = { role: 'user' | 'assistant'; text: string; code?: string; newFile?: string; error?: boolean; applied?: boolean };
const KEY_CODES = ['quota', 'invalid_key', 'no_key', 'model'];
const norm = (s: string) => s.replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trim();
const QUICK: { mode: AskMode; label: string; ask: string }[] = [
  { mode: 'explain', label: '💡 Explain', ask: 'Explain this code.' },
  { mode: 'bugs', label: '🐞 Find bugs', ask: 'Find bugs and risky edge cases.' },
  { mode: 'optimize', label: '⚡ Optimise', ask: 'Make it faster or use less memory.' },
  { mode: 'document', label: '📝 Document', ask: 'Add comments and documentation.' },
  { mode: 'tests', label: '🧪 Write tests', ask: 'Write tests for this code.' },
];

function AiError({ msg, code, onOpenSettings }: { msg: string; code?: string; onOpenSettings: () => void }) {
  return <div className="err">{msg} {KEY_CODES.includes(code ?? '') && <button className="linkbtn" onClick={onOpenSettings}>Open Settings → API key</button>}</div>;
}

// ✨ AI: ask about your code, a line-by-line review, generated test cases, and complexity. Uses your own Gemini key.
// Proposed changes are shown as a diff first; nothing is ever written into your code without you pressing Apply.
export default function AiPanel(p: Props) {
  const [tab, setTab] = useState<'ask' | 'review' | 'tests' | 'complexity'>('ask');
  return (
    <div className="out ai">
      <div className="seg ai-seg" role="tablist" aria-label="AI tools">
        {(['ask', 'review', 'tests', ...(p.showComplexity ? ['complexity'] : [])] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t as typeof tab)}>{{ ask: 'Ask', review: 'Review', tests: 'Tests', complexity: 'Complexity' }[t]}</button>
        ))}
      </div>
      <div className={`ai-body ${tab}`}>
        {tab === 'ask' && <Ask {...p} />}
        {tab === 'review' && <Review {...p} />}
        {tab === 'tests' && <Tests {...p} />}
        {tab === 'complexity' && <Complexity {...p} />}
      </div>
      <p className="muted small ai-foot">AI answers can be wrong. Needs internet and your Gemini key; each action is one AI request.</p>
    </div>
  );
}

// ---------- Ask ByteRush ----------
function Ask({ lang, code, file, files, theme, monacoLang, getSelection, onApply, onNewFile, onOpenSettings }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [errCode, setErrCode] = useState('');
  const [review, setReview] = useState<Msg | null>(null);
  const [convertTo, setConvertTo] = useState<QLang>(lang === 'python' ? 'java' : 'python');
  const ac = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const markApplied = (m: Msg) => setMsgs((all) => all.map((x) => (x === m ? { ...x, applied: true } : x)));
  const send = async (mode: AskMode, text: string) => {
    if (busy) return;
    const selection = getSelection();
    const label = selection ? `${text}\n_(about the selected lines)_` : text;
    const history = msgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: 'user', text: label }]); setQ(''); setBusy(true); setErrCode('');
    ac.current = new AbortController();
    const r = await askAi({ mode, code, selection, question: text, file, files, language: lang, history }, ac.current.signal);
    setBusy(false); ac.current = null;
    if (!r.ok) { setErrCode(r.code ?? ''); setMsgs((m) => [...m, { role: 'assistant', text: r.message, error: true }]); return; }
    setMsgs((m) => [...m, { role: 'assistant', text: r.answer, code: r.code || undefined, newFile: r.codeIsNewFile ? (r.suggestedFileName || `Test${LANGS[lang].file.slice(LANGS[lang].file.lastIndexOf('.'))}`) : undefined }]);
    setTimeout(() => end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50);
  };

  return (
    <div className="ai-ask">
      <div className="ai-quick">
        {QUICK.map((x) => <button key={x.mode} onClick={() => void send(x.mode, x.ask)} disabled={busy || !code.trim()}>{x.label}</button>)}
        <span className="ai-convert"><button onClick={() => void send('convert', `Convert this program to ${LANGS[convertTo].name}.`)} disabled={busy || !code.trim()}>🔁 Convert to</button>
          <select aria-label="Convert to" value={convertTo} onChange={(e) => setConvertTo(e.target.value as QLang)}>{(Object.keys(LANGS) as QLang[]).filter((l) => l !== lang).map((l) => <option key={l} value={l}>{LANGS[l].name}</option>)}</select></span>
      </div>
      <p className="muted small">Select lines in the editor to ask about just those. {files?.length ? 'The other files of your project are sent as context.' : ''}</p>
      <div className="ai-chat" aria-live="polite">
        {!msgs.length && <div className="empty ai-empty"><div className="big">✨</div><p>Ask anything about your code: why it fails, what a line does, how to make it faster, or to write something new.</p></div>}
        {msgs.map((m, i) => (
          <div key={i} className={`ai-msg ${m.role} ${m.error ? 'error' : ''}`}>
            {m.role === 'user' ? <p>{m.text}</p> : m.error ? <AiError msg={m.text} code={errCode} onOpenSettings={onOpenSettings} /> : <Markdown text={m.text} lang={lang} />}
            {m.code && (m.applied ? <p className="ok small">✓ Applied to {m.newFile ?? file}. 🕘 History has your previous version.</p>
              : (() => { const st = diffStats(m.newFile ? '' : code, m.code); return <button className="primary" onClick={() => setReview(m)}>{m.newFile ? `👀 Review new file ${m.newFile}` : `👀 Review the change (+${st.added} −${st.removed})`}</button>; })())}
          </div>
        ))}
        {busy && <div className="ai-msg assistant"><div className="skel w80" /><div className="skel w60" /><button onClick={() => ac.current?.abort()}>Cancel</button></div>}
        <div ref={end} />
      </div>
      <form className="ai-input" onSubmit={(e) => { e.preventDefault(); if (q.trim()) void send('question', q.trim()); }}>
        <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={2} placeholder="Ask about your code… (Enter sends, Shift+Enter for a new line)" maxLength={4000}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (q.trim()) void send('question', q.trim()); } }} aria-label="Ask about your code" />
        <div className="row" style={{ margin: 0 }}>
          <button className="primary" type="submit" disabled={busy || !q.trim()}>Send</button>
          <button type="button" onClick={() => void send('generate', q.trim())} disabled={busy || !q.trim()} title="Write new code for what you described (shown as a change to review)">Generate code</button>
          {msgs.length > 0 && <button type="button" onClick={() => setMsgs([])} disabled={busy}>Clear chat</button>}
        </div>
      </form>
      {review?.code !== undefined && (
        <Modal title={review.newFile ? `New file: ${review.newFile}` : `Review the AI's change to ${file}`} onClose={() => setReview(null)} wide="x">
          <p className="muted small">Red = removed, green = added. Nothing changes until you press Apply{review.newFile ? '' : ' (and 🕘 History keeps your current version)'}.</p>
          <DiffView original={review.newFile ? '' : code} modified={review.code} language={monacoLang} theme={theme} labels={[review.newFile ? '(new file)' : 'your code now', 'suggested by AI']} height="56vh" />
          <div className="row">
            {review.newFile && onNewFile
              ? <button className="primary" onClick={() => void onNewFile(review.newFile!, review.code!).then((ok) => { if (ok) { markApplied(review); setReview(null); } })}>Create {review.newFile}</button>
              : <button className="primary" onClick={() => { onApply(review.code!); markApplied(review); setReview(null); }}>✓ Apply to {file}</button>}
            <button onClick={() => { void navigator.clipboard?.writeText(review.code!); }}>Copy</button>
            <button onClick={() => setReview(null)}>Discard</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------- Review ----------
function Review({ lang, code, file, onReveal, onMarkers, onOpenSettings }: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ msg: string; code?: string } | null>(null);
  const [res, setRes] = useState<{ summary: string; comments: ReviewComment[]; forCode: string } | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    const r = await reviewCode(code, lang, file);
    setBusy(false);
    if (!r.ok) { setErr({ msg: r.message, code: r.code }); return; }
    setRes({ summary: r.summary, comments: r.comments, forCode: code });
    onMarkers(r.comments.map((c) => ({ line: c.line, endLine: c.endLine, message: `${c.message}${c.suggestion ? ` Suggestion: ${c.suggestion}` : ''}`, severity: c.severity })));
  };
  const stale = res && res.forCode !== code;
  return (
    <div>
      <div className="row"><button className="primary" onClick={() => void run()} disabled={busy || !code.trim()}>{busy ? 'Reviewing…' : res ? '↻ Review again' : '🔎 Review my code'}</button>
        {res && <button onClick={() => { setRes(null); onMarkers([]); }}>Clear marks</button>}</div>
      <p className="muted small">Comments appear as <span className="ai-sq info">blue</span> and <span className="ai-sq warn">yellow</span> underlines in the editor. They are AI suggestions, not verified errors: only the compiler's errors are red.</p>
      {busy && <><div className="skel w80" /><div className="skel w60" /></>}
      {err && <AiError msg={err.msg} code={err.code} onOpenSettings={onOpenSettings} />}
      {res && <>
        {stale && <div className="hint">Your code changed since this review. Line numbers may be off: review again.</div>}
        {res.summary && <p>{res.summary}</p>}
        {!res.comments.length && <div className="okbox">No issues found. Nice work.</div>}
        {res.comments.map((c, i) => (
          <div key={i} className={`ai-comment ${c.severity}`}>
            <div className="ai-chead"><button className="linkbtn" onClick={() => onReveal(c.line)}>Line {c.line}{c.endLine > c.line ? `–${c.endLine}` : ''}</button> <span className="chip">{c.category}</span> <span className={c.severity === 'warning' ? 'warn' : 'muted'}>{c.severity === 'warning' ? 'possible problem' : 'suggestion'}</span></div>
            <p>{c.message}</p>
            {c.suggestion && <p className="muted small">💡 {c.suggestion}</p>}
          </div>
        ))}
      </>}
    </div>
  );
}

// ---------- Tests ----------
type TestRun = { status: 'pass' | 'fail' | 'ran' | 'crash' | 'timeout'; output: string };
const CAT_ICON: Record<GenTest['category'], string> = { normal: '✓', edge: '◇', boundary: '⇥', invalid: '⚠', stress: '⚡' };
function Tests({ lang, code, onOpenSettings, runInputs }: Props) {
  const [busy, setBusy] = useState<'gen' | 'run' | null>(null);
  const [err, setErr] = useState<{ msg: string; code?: string } | null>(null);
  const [format, setFormat] = useState('');
  const [tests, setTests] = useState<GenTest[]>([]);
  const [runs, setRuns] = useState<(TestRun | null)[]>([]);
  const [compileErr, setCompileErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const gen = async () => {
    setBusy('gen'); setErr(null); setRuns([]); setCompileErr('');
    const r = await generateTests(code, lang);
    setBusy(null);
    if (!r.ok) { setErr({ msg: r.message, code: r.code }); return; }
    setTests(r.tests); setFormat(r.format);
  };
  const runAll = async () => {
    setBusy('run'); setCompileErr('');
    const r = await runInputs(tests.map((t) => t.input));
    setBusy(null);
    if (r.status === 'compile_error') { setCompileErr(r.stderr); return; }
    if (r.status !== 'ok') { setErr({ msg: r.status === 'cancelled' ? 'Stopped.' : r.message || 'The tests could not run.' }); return; }
    setRuns(r.results.map((x, i) => {
      const t = tests[i];
      if (x.status === 'timeout') return { status: 'timeout', output: x.stdout };
      if (x.status !== 'ok') return { status: 'crash', output: (x.stdout + '\n' + x.stderr).trim() };
      if (!t.expected.trim()) return { status: 'ran', output: x.stdout };
      return { status: norm(x.stdout) === norm(t.expected) ? 'pass' : 'fail', output: x.stdout };
    }));
  };
  const passed = runs.filter((r) => r?.status === 'pass').length;
  const withExpected = tests.filter((t) => t.expected.trim()).length;
  return (
    <div>
      <div className="row">
        <button className="primary" onClick={() => void gen()} disabled={!!busy || !code.trim()}>{busy === 'gen' ? 'Designing tests…' : tests.length ? '↻ New tests' : '🧪 Generate test cases'}</button>
        {tests.length > 0 && <button onClick={() => void runAll()} disabled={!!busy}>{busy === 'run' ? 'Running…' : '▶ Run all'}</button>}
      </div>
      <p className="muted small">Normal, edge, boundary, invalid and stress inputs, run against your real program. Expected outputs are the AI's prediction: if one looks wrong, trust your reasoning.</p>
      {err && <AiError msg={err.msg} code={err.code} onOpenSettings={onOpenSettings} />}
      {compileErr && <div className="err"><b>Your code couldn't compile.</b><pre className="bad">{compileErr}</pre></div>}
      {format && <p className="small"><b>Input format:</b> {format}</p>}
      {runs.length > 0 && <div className={passed === withExpected ? 'okbox' : 'hint'}>{passed} of {withExpected} tests with a predicted answer passed{tests.length > withExpected ? ` · ${tests.length - withExpected} ran without a predicted answer` : ''}.</div>}
      {tests.map((t, i) => {
        const r = runs[i];
        return (
          <div key={i} className={`ai-test ${r?.status ?? ''}`}>
            <button className="ai-thead" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
              <span className="chip" title={t.category}>{CAT_ICON[t.category]} {t.category}</span> <b>{t.name}</b>
              <span className="ai-tstat">{r ? { pass: '✓ pass', fail: '✗ fail', ran: 'ran', crash: '✗ crashed', timeout: '⏱ too slow' }[r.status] : ''}</span>
            </button>
            {open === i && <div className="ai-tbody">
              {t.why && <p className="muted small">{t.why}</p>}
              <div className="ai-tcols"><div><div className="label">INPUT</div><pre>{t.input || '(empty)'}</pre></div>
                <div><div className="label">EXPECTED (AI)</div><pre>{t.expected || '(not predicted)'}</pre></div>
                {r && <div><div className="label">YOUR OUTPUT</div><pre className={r.status === 'pass' ? '' : r.status === 'ran' ? '' : 'bad'}>{r.output || '(no output)'}</pre></div>}</div>
            </div>}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Complexity (for languages whose Playground has no Analysis tab) ----------
function Complexity({ code, onOpenSettings }: Props) {
  const [a, setA] = useState<Analysis | null>(null);
  const [forCode, setFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(''); const [errCode, setErrCode] = useState('');
  const run = async () => { setBusy(true); setErr(''); const r = await analyzeCode(code); setBusy(false); if (!r.ok) { setErr(r.message); setErrCode(r.code ?? ''); return; } setA(r.analysis); setFor(code); };
  return <AnalysisPanel analysis={a} loading={busy} error={err} errorCode={errCode} stale={Boolean(a) && forCode !== code} onAnalyze={() => void run()} onOpenSettings={onOpenSettings} />;
}
