import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ALGOS, GRAPH, parseCode, type CodeLang, type Frame, type Mark } from '../utils/visualiser';
import { ROADMAPS } from '../data/roadmaps';
import { challengeById, challengeToPractice, roadmapDone, toggleRoadmapStep } from '../utils/learning';
import type { PracticeProblem } from '../types/question';
import type { QLang } from '../utils/languages';
import { DAILY_LESSONS, loadLearn, quizAt, quizPlan, recordLesson, starsFor, type LearnLog } from '../utils/learnQuiz';
import { getPref, setPref } from '../utils/prefs';
import { todayKey } from '../utils/dates';

const DEFAULT_LANG: Record<QLang, CodeLang> = { java: 'java', python: 'python', c: 'c', cpp: 'c', js: 'java' };
const CODE_NAMES: Record<CodeLang, string> = { python: 'Python', java: 'Java', c: 'C / C++' };
const parseNums = (s: string) => s.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n)).slice(0, 16).map((n) => Math.round(Math.max(-99, Math.min(99, n))));

// ---------- views of one frame ----------
function ArrayView({ f }: { f: Frame }) {
  const a = f.array!; const max = Math.max(1, ...a.map(Math.abs));
  const ptrAt = (i: number) => Object.entries(f.ptrs ?? {}).filter(([, v]) => v === i).map(([k]) => k).join(' ');
  return <div className="vz-bars">{a.map((v, i) => (
    <div key={i} className={`vz-bar ${f.marks?.[i] ?? ''}`}><span style={{ '--h': `${Math.max(6, (Math.abs(v) / max) * 100)}%` } as CSSProperties}>{v}</span><small>{i}</small><em>{ptrAt(i) && <b>{ptrAt(i)}</b>}</em></div>
  ))}</div>;
}
function ListView({ f }: { f: Frame }) {
  const l = f.list!;
  if (!l.items.length) return <div className="vz-list empty muted">(empty)</div>;
  return <div className={`vz-list ${l.kind}`}>
    {l.kind === 'linked' && <span className="vz-tag">head →</span>}
    {l.kind === 'queue' && <span className="vz-tag">front</span>}
    {(l.kind === 'stack' ? [...l.items].map((v, i) => ({ v, i })).reverse() : l.items.map((v, i) => ({ v, i }))).map(({ v, i }) => (
      <span key={`${i}-${v}`} className="vz-item-wrap"><span className={`vz-item ${l.marks?.[i] ?? ''}`}>{v}</span>{l.kind === 'linked' && <span className="vz-arrow">→</span>}</span>))}
    {l.kind === 'linked' && <span className="vz-tag">null</span>}
    {l.kind === 'queue' && <span className="vz-tag">back</span>}
    {l.kind === 'stack' && <span className="vz-tag">bottom</span>}
  </div>;
}
function TreeView({ f }: { f: Frame }) {
  const t = f.tree!; const w = Math.max(1, t.nodes.length); const X = (x: number) => 30 + (x * 440) / Math.max(1, w - 1 || 1); const Y = (y: number) => 30 + y * 60;
  return <div><svg className="vz-svg" viewBox={`0 0 500 ${Math.max(120, 60 + Math.max(0, ...t.nodes.map((n) => n.y)) * 60)}`} role="img" aria-label="Binary search tree">
    {t.nodes.map((n, i) => (n.parent !== undefined ? <line key={`e${i}`} x1={X(t.nodes[n.parent].x)} y1={Y(t.nodes[n.parent].y)} x2={X(n.x)} y2={Y(n.y)} className="vz-edge" /> : null))}
    {t.nodes.map((n, i) => <g key={i} className={`vz-node ${t.marks?.[i] ?? ''}`}><circle cx={X(n.x)} cy={Y(n.y)} r={17} /><text x={X(n.x)} y={Y(n.y) + 5} textAnchor="middle">{n.v}</text></g>)}
  </svg>{t.out && <p className="mono small">Visited: {t.out.join(', ')}</p>}</div>;
}
function GraphView({ f }: { f: Frame }) {
  const g = f.graph!; const P = GRAPH.nodes;
  return <div><svg className="vz-svg" viewBox="-20 0 250 300" role="img" aria-label="Graph">
    {GRAPH.edges.map(([a, b], i) => { const on = g.edge && ((g.edge[0] === a && g.edge[1] === b) || (g.edge[0] === b && g.edge[1] === a)); return <line key={i} x1={P[a][0]} y1={P[a][1]} x2={P[b][0]} y2={P[b][1]} className={`vz-edge ${on ? 'on' : ''}`} />; })}
    {P.map(([x, y], i) => <g key={i} className={`vz-node ${g.current === i ? 'cmp' : g.visited.includes(i) ? 'done' : ''}`}><circle cx={x} cy={y} r={17} /><text x={x} y={y + 5} textAnchor="middle">{i}</text></g>)}
  </svg><p className="mono small">Waiting (queue / path): [{g.frontier.join(', ')}] · Order: {g.order.join(' → ') || '–'}</p></div>;
}
function CallView({ f }: { f: Frame }) {
  const c = f.calls!;
  return <div className="vz-calls"><div><div className="label">CALL STACK (top first)</div>{c.stack.length ? [...c.stack].reverse().map((s, i) => <div key={i} className={`vz-frame ${i === 0 ? 'top' : ''}`}>{s}</div>) : <p className="muted small">(empty)</p>}</div>
    <div><div className="label">RETURNED</div><div className="vz-done">{c.done.map((s, i) => <span key={i} className="chip">{s}</span>)}</div></div></div>;
}
function BoardView({ f }: { f: Frame }) {
  const b = f.board!;
  return <div className="vz-board" style={{ gridTemplateColumns: `repeat(${b.n}, 34px)` }}>{Array.from({ length: b.n * b.n }, (_, k) => {
    const r = Math.floor(k / b.n); const c = k % b.n; const q = b.queens[r] === c; const t = b.try && b.try[0] === r && b.try[1] === c;
    return <span key={k} className={`vz-cell ${(r + c) % 2 ? 'dark' : ''} ${t ? (b.bad ? 'bad' : 'try') : ''}`}>{q ? '♛' : t ? '?' : ''}</span>;
  })}</div>;
}

// ---------- the visualiser ----------
const GROUP_ICON: Record<string, string> = { Sorting: '📊', Searching: '🔎', 'Data structures': '🧱', Trees: '🌳', Graphs: '🕸️', 'Recursion & backtracking': '🌀' };
const LEVEL: Record<string, 1 | 2 | 3> = { bubble: 1, selection: 1, insertion: 1, linear: 1, stack: 1, queue: 1, binary: 2, linked: 2, merge: 2, bst: 2, bfs: 2, dfs: 2, fib: 2, quick: 3, queens: 3 };
const LEVEL_NAME = ['', 'Beginner', 'Intermediate', 'Advanced'];
const MAX_STARS = ALGOS.length * 3;
const randomValues = () => Array.from({ length: 7 + Math.floor(Math.random() * 3) }, () => 1 + Math.floor(Math.random() * 99)).join(', ');
const nextUp = (log: LearnLog) => ALGOS.find((a) => (log.stars[a.id] ?? 0) < 3) ?? ALGOS[0];

function Stars({ n, big = false }: { n: number; big?: boolean }) {
  return <span className={`lr-stars ${big ? 'big' : ''}`} aria-label={`${n} of 3 stars`}>{[1, 2, 3].map((k) => <span key={k} className={k <= n ? 'on' : ''} style={{ '--d': `${k * 0.18}s` } as CSSProperties}>★</span>)}</span>;
}

// Your progress across all algorithms, and the one to do next.
function LearnHero({ log, onPick }: { log: LearnLog; onPick: (id: string) => void }) {
  const stars = ALGOS.reduce((s, a) => s + (log.stars[a.id] ?? 0), 0);
  const mastered = ALGOS.filter((a) => (log.stars[a.id] ?? 0) >= 3).length;
  const today = log.days[todayKey()] ?? 0;
  const ring = Math.min(1, today / DAILY_LESSONS);
  const next = nextUp(log);
  return (
    <div className="lr-hero">
      <div className="lr-ring" style={{ '--p': ring } as CSSProperties} title={`${today} of ${DAILY_LESSONS} lessons today`}>
        <span><b>{Math.min(today, DAILY_LESSONS)}/{DAILY_LESSONS}</b><small>today</small></span>
      </div>
      <div className="lr-hero-main">
        <h3>{today >= DAILY_LESSONS ? 'Daily goal done. Keep the run going?' : today ? `${DAILY_LESSONS - today} more lesson${DAILY_LESSONS - today === 1 ? '' : 's'} for today's goal` : 'Watch it, then predict it'}</h3>
        <p className="muted small">Each lesson plays an algorithm step by step and stops to ask what happens next. Predict right to build a combo and earn up to ★★★.</p>
        <div className="lr-stats">
          <span><b>★ {stars}</b><small>/ {MAX_STARS} stars</small></span>
          <span><b>🏆 {mastered}</b><small>/ {ALGOS.length} mastered</small></span>
          <span><b>🔥 {log.bestCombo}</b><small>best combo</small></span>
        </div>
      </div>
      <button className="primary lr-continue" onClick={() => onPick(next.id)}>
        <small>{(log.stars[next.id] ?? 0) ? 'Improve' : 'Up next'}</small>{GROUP_ICON[next.group]} {next.name} →
      </button>
    </div>
  );
}

// Every algorithm as a card, with its stars.
function Gallery({ id, log, onPick }: { id: string; log: LearnLog; onPick: (id: string) => void }) {
  const groups = [...new Set(ALGOS.map((a) => a.group))];
  // Opens on the current algorithm's topic (one short row), so the lesson stays near the top of the page.
  const [group, setGroup] = useState<string>(() => ALGOS.find((a) => a.id === id)?.group ?? 'all');
  const list = ALGOS.filter((a) => group === 'all' || a.group === group);
  return (
    <div className="lr-gallery">
      <div className="lr-filters" role="tablist" aria-label="Topics">
        <button role="tab" aria-selected={group === 'all'} className={group === 'all' ? 'on' : ''} onClick={() => setGroup('all')}>All</button>
        {groups.map((g) => { const done = ALGOS.filter((a) => a.group === g && (log.stars[a.id] ?? 0) >= 3).length; const total = ALGOS.filter((a) => a.group === g).length;
          return <button key={g} role="tab" aria-selected={group === g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>{GROUP_ICON[g]} {g} <small>{done}/{total}</small></button>; })}
      </div>
      <div className="lr-cards">
        {list.map((a) => { const s = log.stars[a.id] ?? 0; return (
          <button key={a.id} className={`lr-card ${a.id === id ? 'on' : ''} ${s >= 3 ? 'mastered' : ''}`} onClick={() => onPick(a.id)} aria-pressed={a.id === id}>
            <span className="lr-card-top"><span className="lr-card-icon" aria-hidden>{GROUP_ICON[a.group]}</span>{s === 0 ? <span className="lr-new">NEW</span> : <Stars n={s} />}</span>
            <b>{a.name}</b>
            <small className="muted">{a.desc}</small>
            <span className="lr-level" title={LEVEL_NAME[LEVEL[a.id] ?? 1]}>{[1, 2, 3].map((k) => <i key={k} className={k <= (LEVEL[a.id] ?? 1) ? 'on' : ''} />)}<small>{LEVEL_NAME[LEVEL[a.id] ?? 1]}</small></span>
          </button>); })}
      </div>
    </div>
  );
}

type Result = { stars: number; right: number; asked: number; improved: boolean; combo: number };
function Visualiser({ lang, id, log, onPick, onFinish }: { lang: QLang; id: string; log: LearnLog; onPick: (id: string) => void; onFinish: (id: string, stars: number, combo: number) => boolean }) {
  const algo = ALGOS.find((a) => a.id === id)!;
  const [input, setInput] = useState('38, 27, 43, 3, 9, 82, 10');
  const [target, setTarget] = useState(43);
  const [num, setNum] = useState(4);
  const [codeLang, setCodeLang] = useState<CodeLang>(DEFAULT_LANG[lang]);
  const [mode, setMode] = useState<'predict' | 'watch'>(() => getPref('byterush-learn-mode', 'predict'));
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(800);
  const [answers, setAnswers] = useState<Record<number, { choice: number; right: boolean }>>({});
  const [asking, setAsking] = useState<number | null>(null);
  const [resume, setResume] = useState(false);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const src = useRef<HTMLPreElement>(null);

  const frames = useMemo(() => { const nums = parseNums(input); return algo.gen(nums.length ? nums : [5, 3, 8, 1], algo.input === 'number' ? num : target); }, [algo, input, target, num]);
  const plan = useMemo(() => (mode === 'predict' ? quizPlan(algo.id, frames, target) : []), [mode, algo.id, frames, target]);
  const last = frames.length - 1;
  const restart = () => { setStep(0); setReached(0); setPlaying(false); setAnswers({}); setAsking(null); setCombo(0); setMaxCombo(0); setResult(null); };
  useEffect(restart, [frames, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPref('byterush-learn-mode', mode), [mode]);

  const goTo = (s: number) => { setStep(s); setReached((r) => Math.max(r, s)); };
  // Moving forward stops at a question the learner has not answered yet.
  const forward = () => {
    if (step >= last) return;
    if (plan.includes(step) && !answers[step]) { setResume(playing); setPlaying(false); setAsking(step); return; }
    goTo(step + 1);
  };
  useEffect(() => {
    if (!playing || asking !== null) return;
    if (step >= last) { setPlaying(false); return; }
    const t = setTimeout(forward, speed);
    return () => clearTimeout(t);
  }); // re-armed after every render while playing
  // The end of a run: work out the stars once.
  useEffect(() => {
    if (step !== last || result || reached !== last || last === 0) return;
    const asked = plan.length; const right = plan.filter((i) => answers[i]?.right).length;
    const stars = mode === 'watch' ? 1 : starsFor(right, asked);
    setResult({ stars, right, asked, combo: maxCombo, improved: onFinish(algo.id, stars, maxCombo) });
  }, [step, last, reached]); // eslint-disable-line react-hooks/exhaustive-deps

  const quiz = asking !== null ? quizAt(algo.id, frames, asking, target) : null;
  const picked = asking !== null ? answers[asking] : undefined;
  const answer = (choice: number) => {
    if (asking === null || !quiz || picked) return;
    const right = choice === quiz.answer;
    setAnswers((a) => ({ ...a, [asking]: { choice, right } }));
    const c = right ? combo + 1 : 0; setCombo(c); setMaxCombo((m) => Math.max(m, c));
  };
  const carryOn = () => { if (asking === null) return; const at = asking; setAsking(null); goTo(at + 1); if (resume) setPlaying(true); };
  // A right answer carries on by itself after a moment.
  useEffect(() => { if (!picked?.right) return; const t = setTimeout(carryOn, 1100); return () => clearTimeout(t); }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard: Space plays or pauses, ← and → step, 1–4 answer a question, Enter continues.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (quiz && !picked && /^[1-4]$/.test(e.key) && Number(e.key) <= quiz.options.length) { e.preventDefault(); answer(Number(e.key) - 1); return; }
      if (quiz && picked && e.key === 'Enter') { e.preventDefault(); carryOn(); return; }
      if (asking !== null) return;
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setPlaying(false); forward(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setPlaying(false); setStep((s) => Math.max(0, s - 1)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const togglePlay = () => { if (result || step >= last) { restart(); setPlaying(true); return; } setPlaying((p) => !p); };

  const f = frames[Math.min(step, last)];
  const code = useMemo(() => parseCode(algo.code[codeLang]), [algo, codeLang]);
  const line = code.lines[f.label];
  // Keep the running line in view inside the code box (without scrolling the page).
  useEffect(() => {
    const box = src.current; const el = box?.querySelector<HTMLElement>('.vz-line.on');
    if (!box || !el) return;
    if (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop - box.clientHeight / 2;
  }, [line, codeLang]);

  const seen = frames.slice(0, step + 1);
  const isArray = !!f.array;
  const compares = seen.filter((x) => x.label === 'cmp' || x.label === 'mid').length;
  const moves = seen.filter((x) => ['swap', 'shift'].includes(x.label)).length;
  const rightSoFar = plan.filter((i) => answers[i]?.right).length;
  const answered = plan.filter((i) => answers[i]).length;
  const nextAlgo = ALGOS[(ALGOS.findIndex((a) => a.id === algo.id) + 1) % ALGOS.length];
  const tick = (l: string) => (['cmp', 'mid', 'try', 'call', 'key'].includes(l) ? 't-cmp' : ['swap', 'shift', 'pop', 'dequeue', 'back', 'delete'].includes(l) ? 't-swap' : ['done', 'pass', 'merged', 'place', 'found', 'end', 'early', 'insert', 'root', 'base', 'return'].includes(l) ? 't-done' : '');

  return (
    <div className="vz" ref={stage}>
      <div className="lr-lesson-head">
        <div>
          <h3>{GROUP_ICON[algo.group]} {algo.name} <Stars n={log.stars[algo.id] ?? 0} /></h3>
          <p className="muted small">{algo.desc} <span className="lr-cx">{algo.complexity}</span></p>
        </div>
        <div className="seg lr-mode" role="radiogroup" aria-label="Lesson mode">
          <button role="radio" aria-checked={mode === 'predict'} className={mode === 'predict' ? 'on' : ''} onClick={() => setMode('predict')} title="The lesson stops to ask what happens next. Earn up to 3 stars.">🎯 Predict</button>
          <button role="radio" aria-checked={mode === 'watch'} className={mode === 'watch' ? 'on' : ''} onClick={() => setMode('watch')} title="Just watch it play. Earns 1 star.">👀 Watch</button>
        </div>
      </div>

      <div className="vz-top">
        {(algo.input === 'array' || algo.input === 'sorted' || algo.input === 'tree') && <label>Values <input value={input} onChange={(e) => setInput(e.target.value)} aria-label="Values, separated by commas" /></label>}
        {(algo.input === 'array' || algo.input === 'sorted' || algo.input === 'tree') && <button className="lr-dice" onClick={() => setInput(randomValues())} title="Try it on random values">🎲 Random</button>}
        {(algo.id === 'linear' || algo.id === 'binary') && <label>Find <input type="number" value={target} onChange={(e) => setTarget(Number(e.target.value))} style={{ width: 70 }} /></label>}
        {algo.input === 'number' && <label>n <select value={num} onChange={(e) => setNum(Number(e.target.value))}>{(algo.id === 'queens' ? [4, 5, 6] : [2, 3, 4, 5, 6]).map((n) => <option key={n}>{n}</option>)}</select></label>}
        <span className="lr-counters">
          {mode === 'predict' && plan.length > 0 && <span title="Questions answered right"><b>{rightSoFar}/{plan.length}</b> right</span>}
          {isArray && <span title="Comparisons so far"><b>{compares}</b> compares</span>}
          {isArray && moves > 0 && <span title="Values moved so far"><b>{moves}</b> moves</span>}
          {combo > 1 && <span key={combo} className="lr-combo">🔥 ×{combo}</span>}
        </span>
      </div>

      <div className="vz-main">
        <div className="vz-stage">
          <div className={`vz-canvas ${result ? 'dim' : ''}`}>
            {f.array && <ArrayView f={f} />}{f.list && <ListView f={f} />}{f.tree && <TreeView f={f} />}{f.graph && <GraphView f={f} />}{f.calls && <CallView f={f} />}{f.board && <BoardView f={f} />}
            {result && <div className="lr-result" role="status">
              <Stars n={result.stars} big />
              <h3>{result.stars === 3 ? 'Perfect!' : result.stars === 2 ? 'Nice work!' : 'Lesson complete'}</h3>
              <p className="small">{mode === 'watch' ? 'Switch to 🎯 Predict to earn up to 3 stars.' : result.asked ? <>You predicted <b>{result.right} of {result.asked}</b> moves{result.combo > 1 ? <> · best combo <b>🔥 {result.combo}</b></> : null}.</> : 'No questions in this one: finishing it is mastering it.'}{result.improved ? ' New best!' : ''}</p>
              <div className="row">
                {(algo.input === 'array' || algo.input === 'sorted' || algo.input === 'tree') && <button onClick={() => setInput(randomValues())}>🎲 New values</button>}
                <button onClick={() => { restart(); setPlaying(true); }}>↻ Replay</button>
                <button className="primary" onClick={() => onPick(result.stars < 3 && mode === 'predict' ? algo.id : nextAlgo.id)}>{result.stars < 3 && mode === 'predict' ? 'Try for ★★★' : `Next: ${nextAlgo.name} →`}</button>
              </div>
            </div>}
          </div>

          {quiz ? (
            <div className={`lr-quiz ${picked ? (picked.right ? 'right' : 'wrong') : ''}`} role="group" aria-label="Predict the next step">
              <div className="lr-quiz-q"><span className="lr-quiz-tag">🎯 Predict</span>{quiz.prompt}</div>
              <div className="lr-quiz-opts">{quiz.options.map((o, k) => (
                <button key={k} onClick={() => answer(k)} disabled={!!picked}
                  className={picked ? (k === quiz.answer ? 'correct' : k === picked.choice ? 'picked' : '') : ''}><kbd>{k + 1}</kbd>{o}</button>))}</div>
              {picked && <div className="lr-quiz-why">{picked.right ? <b>✓ Right!{combo > 1 ? ` 🔥 ×${combo}` : ''}</b> : <b>✗ Not quite.</b>} {quiz.why}
                {!picked.right && <button className="primary" onClick={carryOn}>Continue ⏎</button>}</div>}
            </div>
          ) : <div className="vz-note" aria-live="polite">{f.note}</div>}

          <div className="lr-timeline" aria-hidden>
            {frames.map((x, i) => <span key={i} className={`${tick(x.label)} ${i <= step ? 'past' : ''} ${i === step ? 'now' : ''} ${mode === 'watch' || i <= reached ? 'go' : ''}`}
              onClick={() => { if (mode === 'watch' || i <= reached) { setPlaying(false); setAsking(null); setStep(i); } }}>
              {plan.includes(i) && <i className={answers[i] ? (answers[i].right ? 't-ok' : 't-bad') : ''} />}</span>)}
          </div>
          <div className="vz-ctl" role="toolbar" aria-label="Playback">
            <button onClick={restart} title="Start again">⏮</button>
            <button onClick={() => { setPlaying(false); setAsking(null); setStep((s) => Math.max(0, s - 1)); }} disabled={step === 0} title="Step back (←)">◀</button>
            <button className="primary lr-play" onClick={togglePlay} disabled={asking !== null} title="Play or pause (Space)">{playing ? '⏸ Pause' : result || step >= last ? '↻ Again' : step === 0 ? '▶ Start lesson' : '▶ Play'}</button>
            <button onClick={() => { setPlaying(false); forward(); }} disabled={step >= last || asking !== null} title="Step forward (→)">▶|</button>
            <span className="muted small">Step {step + 1} / {frames.length}{mode === 'predict' && plan.length ? ` · ${answered}/${plan.length} questions` : ''}</span>
            <label className="small lr-speed">🐢 <input type="range" min={150} max={1500} step={50} value={1650 - speed} onChange={(e) => setSpeed(1650 - Number(e.target.value))} aria-label="Speed" /> 🐇</label>
          </div>
          <div className="vz-legend small muted"><span className="lg lg-cmp" /> comparing <span className="lg lg-swap" /> moving <span className="lg lg-mid" /> chosen <span className="lg lg-done" /> done <span className="lg lg-found" /> found <span className="lr-keys">Space play · ← → step · 1–4 answer</span></div>
        </div>
        <div className="vz-code">
          <div className="lr-code-head"><span className="small muted">The real code · <span className="lr-hl">highlighted</span> = running now</span>
            <div className="seg">{(Object.keys(CODE_NAMES) as CodeLang[]).map((l) => <button key={l} className={codeLang === l ? 'on' : ''} onClick={() => setCodeLang(l)}>{CODE_NAMES[l]}</button>)}</div></div>
          <pre className="vz-src" ref={src}>{code.text.split('\n').map((l, i) => <div key={i} className={line === i + 1 ? 'vz-line on' : 'vz-line'}><span className="ln">{i + 1}</span>{l || ' '}</div>)}</pre>
        </div>
      </div>
    </div>
  );
}

// The lesson area: progress, the algorithm cards, and the lesson itself.
function Lessons({ lang, initial, onLearn }: { lang: QLang; initial?: string | null; onLearn?: (id: string) => void }) {
  const [log, setLog] = useState<LearnLog>(loadLearn);
  const [id, setId] = useState(() => (initial && ALGOS.some((a) => a.id === initial) ? initial : nextUp(loadLearn()).id));
  const [seq, setSeq] = useState(0);
  const lesson = useRef<HTMLDivElement>(null);
  const pick = (next: string) => { setId(next); setSeq((n) => n + 1); requestAnimationFrame(() => lesson.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  const finish = (algo: string, stars: number, combo: number) => { const r = recordLesson(algo, stars, combo); setLog(r.log); onLearn?.(algo); return r.improved; };
  return (
    <div className="lr">
      <LearnHero log={log} onPick={pick} />
      <Gallery id={id} log={log} onPick={pick} />
      <div ref={lesson} className="lr-lesson"><Visualiser key={`${id}-${seq}`} lang={lang} id={id} log={log} onPick={pick} onFinish={finish} /></div>
    </div>
  );
}

// ---------- roadmaps ----------
function Roadmaps({ lang, onPractice, onVisual }: { lang: QLang; onPractice: (p: PracticeProblem) => void; onVisual: (id: string) => void }) {
  const [track, setTrack] = useState(() => ROADMAPS.find((r) => r.lang === lang)?.id ?? 'dsa');
  const [, bump] = useState(0);
  const r = ROADMAPS.find((x) => x.id === track)!;
  const done = new Set(roadmapDone()[track] ?? []);
  const pct = Math.round((100 * r.steps.filter((s) => done.has(s.id)).length) / r.steps.length);
  return (
    <div>
      <div className="seg rm-tracks">{ROADMAPS.map((x) => <button key={x.id} className={track === x.id ? 'on' : ''} onClick={() => setTrack(x.id)}>{x.icon} {x.name}</button>)}</div>
      <div className="rm-head"><b>{r.icon} {r.name}</b><span className="xpbar"><span style={{ width: `${pct}%` }} /></span><small className="muted">{pct}% done</small></div>
      <ol className="rm-steps">{r.steps.map((s, i) => {
        const c = s.practice ? challengeById(s.practice) : undefined;
        return (
          <li key={s.id} className={done.has(s.id) ? 'done' : ''}>
            <label className="rm-check"><input type="checkbox" checked={done.has(s.id)} onChange={() => { toggleRoadmapStep(track, s.id); bump((n) => n + 1); }} aria-label={`Mark "${s.title}" as done`} /><b>{i + 1}. {s.title}</b></label>
            <p className="muted small">{s.detail}</p>
            <div className="row" style={{ margin: '4px 0' }}>
              {c && <button onClick={() => onPractice(challengeToPractice(c, r.lang ?? lang, 'topic'))}>🧪 Practise: {c.title}</button>}
              {s.visual && <button onClick={() => onVisual(s.visual!)}>👁 Visualise</button>}
            </div>
          </li>
        );
      })}</ol>
    </div>
  );
}

// 🎓 Learn: the algorithm visualiser and learning roadmaps. Fully offline.
export default function LearnPage({ lang, onPractice, onLearn }: { lang: QLang; onPractice: (p: PracticeProblem) => void; onLearn?: (algo: string) => void }) {
  const [tab, setTab] = useState<'visual' | 'roadmaps'>('visual');
  const [visualKey, setVisualKey] = useState(0);
  const [visualId, setVisualId] = useState<string | null>(null);
  return (
    <div className="scroll"><div className="pg">
      <h2>🎓 Learn</h2>
      <div className="seg tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'visual'} className={tab === 'visual' ? 'on' : ''} onClick={() => setTab('visual')}>🎮 Algorithm lessons</button>
        <button role="tab" aria-selected={tab === 'roadmaps'} className={tab === 'roadmaps' ? 'on' : ''} onClick={() => setTab('roadmaps')}>🗺 Roadmaps</button>
      </div>
      <section className={tab === 'visual' ? 'lr-wrap' : 'panel'}>
        {tab === 'visual' ? <Lessons key={visualKey} lang={lang} initial={visualId} onLearn={onLearn} />
          : <Roadmaps lang={lang} onPractice={onPractice} onVisual={(id) => { setVisualId(id); setVisualKey((k) => k + 1); setTab('visual'); }} />}
      </section>
    </div></div>
  );
}
