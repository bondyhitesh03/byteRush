import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ALGOS, GRAPH, parseCode, type CodeLang, type Frame, type Mark } from '../utils/visualiser';
import { ROADMAPS } from '../data/roadmaps';
import { challengeById, challengeToPractice, roadmapDone, toggleRoadmapStep } from '../utils/learning';
import type { PracticeProblem } from '../types/question';
import type { QLang } from '../utils/languages';

const DEFAULT_LANG: Record<QLang, CodeLang> = { java: 'java', python: 'python', c: 'c', cpp: 'c', js: 'java' };
const CODE_NAMES: Record<CodeLang, string> = { python: 'Python', java: 'Java', c: 'C / C++' };
const parseNums = (s: string) => s.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n)).slice(0, 16).map((n) => Math.round(Math.max(-99, Math.min(99, n))));

// ---------- views of one frame ----------
function ArrayView({ f }: { f: Frame }) {
  const a = f.array!; const max = Math.max(1, ...a.map(Math.abs));
  const ptrAt = (i: number) => Object.entries(f.ptrs ?? {}).filter(([, v]) => v === i).map(([k]) => k).join(' ');
  return <div className="vz-bars">{a.map((v, i) => (
    <div key={i} className={`vz-bar ${f.marks?.[i] ?? ''}`}><span style={{ '--h': `${Math.max(6, (Math.abs(v) / max) * 100)}%` } as CSSProperties}>{v}</span><small>{i}</small><em>{ptrAt(i)}</em></div>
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
function Visualiser({ lang, initial }: { lang: QLang; initial?: string | null }) {
  const [id, setId] = useState(initial && ALGOS.some((a) => a.id === initial) ? initial : 'bubble');
  const algo = ALGOS.find((a) => a.id === id)!;
  const [input, setInput] = useState('38, 27, 43, 3, 9, 82, 10');
  const [target, setTarget] = useState(43);
  const [num, setNum] = useState(4);
  const [codeLang, setCodeLang] = useState<CodeLang>(DEFAULT_LANG[lang]);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(700);
  const frames = useMemo(() => { const nums = parseNums(input); return algo.gen(nums.length ? nums : [5, 3, 8, 1], algo.input === 'number' ? num : target); }, [algo, input, target, num]);
  useEffect(() => { setStep(0); setPlaying(false); }, [frames]);
  useEffect(() => { if (!playing) return; if (step >= frames.length - 1) { setPlaying(false); return; } const t = setTimeout(() => setStep((s) => s + 1), speed); return () => clearTimeout(t); }, [playing, step, speed, frames.length]);
  const f = frames[Math.min(step, frames.length - 1)];
  const code = useMemo(() => parseCode(algo.code[codeLang]), [algo, codeLang]);
  const line = code.lines[f.label];
  const groups = [...new Set(ALGOS.map((a) => a.group))];
  return (
    <div className="vz">
      <div className="vz-top">
        <label>Algorithm <select value={id} onChange={(e) => setId(e.target.value)}>{groups.map((g) => <optgroup key={g} label={g}>{ALGOS.filter((a) => a.group === g).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>)}</select></label>
        {(algo.input === 'array' || algo.input === 'sorted' || algo.input === 'tree') && <label>Values <input value={input} onChange={(e) => setInput(e.target.value)} aria-label="Values, separated by commas" /></label>}
        {(algo.id === 'linear' || algo.id === 'binary') && <label>Find <input type="number" value={target} onChange={(e) => setTarget(Number(e.target.value))} style={{ width: 70 }} /></label>}
        {algo.input === 'number' && <label>n <select value={num} onChange={(e) => setNum(Number(e.target.value))}>{(algo.id === 'queens' ? [4, 5, 6] : [2, 3, 4, 5, 6]).map((n) => <option key={n}>{n}</option>)}</select></label>}
      </div>
      <p className="muted small">{algo.desc} <b>{algo.complexity}</b>.</p>
      <div className="vz-main">
        <div className="vz-stage">
          <div className="vz-canvas">
            {f.array && <ArrayView f={f} />}{f.list && <ListView f={f} />}{f.tree && <TreeView f={f} />}{f.graph && <GraphView f={f} />}{f.calls && <CallView f={f} />}{f.board && <BoardView f={f} />}
          </div>
          <div className="vz-note" aria-live="polite">{f.note}</div>
          <div className="vz-ctl" role="toolbar" aria-label="Playback">
            <button onClick={() => { setPlaying(false); setStep(0); }} title="Reset">⏮</button>
            <button onClick={() => { setPlaying(false); setStep((s) => Math.max(0, s - 1)); }} disabled={step === 0} title="Step back">◀</button>
            <button className="primary" onClick={() => { if (step >= frames.length - 1) setStep(0); setPlaying(!playing); }} title={playing ? 'Pause' : 'Play'}>{playing ? '⏸ Pause' : '▶ Play'}</button>
            <button onClick={() => { setPlaying(false); setStep((s) => Math.min(frames.length - 1, s + 1)); }} disabled={step >= frames.length - 1} title="Step forward">▶|</button>
            <span className="muted small">Step {step + 1} / {frames.length}</span>
            <label className="small">Speed <input type="range" min={150} max={1500} step={50} value={1650 - speed} onChange={(e) => setSpeed(1650 - Number(e.target.value))} aria-label="Speed" /></label>
          </div>
          <div className="vz-legend small muted"><span className="lg lg-cmp" /> comparing <span className="lg lg-swap" /> moving <span className="lg lg-mid" /> chosen <span className="lg lg-done" /> done <span className="lg lg-found" /> found</div>
        </div>
        <div className="vz-code">
          <div className="seg">{(Object.keys(CODE_NAMES) as CodeLang[]).map((l) => <button key={l} className={codeLang === l ? 'on' : ''} onClick={() => setCodeLang(l)}>{CODE_NAMES[l]}</button>)}</div>
          <pre className="vz-src">{code.text.split('\n').map((l, i) => <div key={i} className={line === i + 1 ? 'vz-line on' : 'vz-line'}><span className="ln">{i + 1}</span>{l || ' '}</div>)}</pre>
        </div>
      </div>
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
export default function LearnPage({ lang, onPractice }: { lang: QLang; onPractice: (p: PracticeProblem) => void }) {
  const [tab, setTab] = useState<'visual' | 'roadmaps'>('visual');
  const [visualKey, setVisualKey] = useState(0);
  const [visualId, setVisualId] = useState<string | null>(null);
  return (
    <div className="scroll"><div className="pg">
      <h2>🎓 Learn</h2>
      <div className="seg tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'visual'} className={tab === 'visual' ? 'on' : ''} onClick={() => setTab('visual')}>👁 Algorithm visualiser</button>
        <button role="tab" aria-selected={tab === 'roadmaps'} className={tab === 'roadmaps' ? 'on' : ''} onClick={() => setTab('roadmaps')}>🗺 Roadmaps</button>
      </div>
      <section className="panel">
        {tab === 'visual' ? <Visualiser key={visualKey} lang={lang} initial={visualId} />
          : <Roadmaps lang={lang} onPractice={onPractice} onVisual={(id) => { setVisualId(id); setVisualKey((k) => k + 1); setTab('visual'); }} />}
      </section>
    </div></div>
  );
}
