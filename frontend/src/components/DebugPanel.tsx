import { useEffect, useState } from 'react';
import type { Debugger, Program } from '../hooks/useDebugger';
import { debugVars, recordDryRun, type DebugVar, type DryStep } from '../services/api';
import type { RunResult } from '../types/run';

const LANG_NAMES: Record<string, string> = { python: 'Python', js: 'JavaScript', java: 'Java', c: 'C', cpp: 'C++' };
const REASON: Record<string, string> = { breakpoint: 'at a breakpoint', step: 'after a step', pause: 'because you pressed Pause', entry: 'at the first line', exception: 'because the program crashed' };

// One variable; arrays, lists and objects open to show what is inside (fetched from the paused program on demand).
function VarRow({ v, dbg, depth }: { v: DebugVar; dbg: Debugger; depth: number }) {
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<DebugVar[] | null>(null);
  const toggle = async () => {
    if (!v.ref) return;
    if (!open && !kids) { const id = dbg.sessionId(); setKids(id ? await debugVars(id, v.ref) : []); }
    setOpen(!open);
  };
  return (
    <>
      <div className="dv-row" style={{ paddingLeft: 6 + depth * 14 }}>
        {v.ref ? <button className="dv-tog" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${v.name}`} onClick={() => void toggle()}>{open ? '▾' : '▸'}</button> : <span className="dv-tog" />}
        <span className="dv-name">{v.name}</span>
        <span className="dv-val" title={v.value}>{v.value}</span>
        <span className="dv-type muted">{v.type}</span>
      </div>
      {open && kids && (kids.length ? kids.map((k, i) => <VarRow key={`${k.name}-${i}`} v={k} dbg={dbg} depth={depth + 1} />) : <div className="muted small" style={{ paddingLeft: 26 + depth * 14 }}>(empty)</div>)}
    </>
  );
}

// The Debug tab: start, pause, step over / into / out, stop; variables, call stack and the program's output.
// Everything here comes from the real debugger of the language (no AI, no guessing).
// 📋 Dry-run table: the real debugger steps through the program and records every line it runs, with the variables at that
// moment, function calls (indented by depth, so recursion shows) and what was printed.
function DryRun({ lang, program, stdin, onOpenLocation, onReveal }: { lang: string; program: () => Program | null; stdin: string; onOpenLocation?: (file: string, line: number) => void; onReveal?: (line: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [compile, setCompile] = useState<RunResult | null>(null);
  const [res, setRes] = useState<{ steps: DryStep[]; truncated: boolean; message: string } | null>(null);
  const [max, setMax] = useState(150);
  const record = async () => {
    const prog = program(); if (!prog) { setErr('The editor is empty - write some code first.'); return; }
    setBusy(true); setErr(''); setCompile(null);
    const r = await recordDryRun({ language: lang, ...prog, stdin, maxSteps: max });
    setBusy(false);
    if (!r.ok) { setErr(r.message); return; }
    if (r.compile) { setCompile(r.compile); setRes(null); return; }
    setRes({ steps: r.steps, truncated: r.truncated, message: r.message });
  };
  const cols: string[] = [];
  for (const st of res?.steps ?? []) for (const k of Object.keys(st.vars)) if (!cols.includes(k) && cols.length < 8) cols.push(k);
  const multiFile = new Set(res?.steps.map((s) => s.file)).size > 1;
  return (
    <div className="dry">
      <div className="row" style={{ margin: '4px 0' }}>
        <button onClick={() => void record()} disabled={busy} title="Run the program step by step with the debugger and record a table">{busy ? 'Recording…' : res ? '↻ Record again' : '📋 Dry-run table'}</button>
        <label className="small muted">Steps <select value={max} onChange={(e) => setMax(Number(e.target.value))}>{[50, 150, 300, 400].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      </div>
      {err && <div className="err">{err}</div>}
      {compile && <div className="err"><b>Your code couldn't compile yet.</b> {compile.errors?.slice(0, 2).map((e, i) => <div key={i}>Line {e.line}: {e.message}</div>)}</div>}
      {res && <>
        <p className="muted small">{res.steps.length} steps recorded by the real debugger{res.truncated ? ` (stopped at ${res.steps.length}; long loops are cut short)` : ''}. Changed values are highlighted. Click a row to see the line.</p>
        {res.message && <div className="err small">{res.message}</div>}
        <div className="dry-wrap"><table className="dry-table">
          <thead><tr><th>#</th><th>Line</th><th>Code</th>{cols.map((c) => <th key={c}>{c}</th>)}<th>Output</th></tr></thead>
          <tbody>{res.steps.map((s, i) => {
            const prev = res.steps.slice(0, i).reverse().find((x) => x.fn === s.fn && x.depth === s.depth);
            return (
              <tr key={s.n} onClick={() => { onOpenLocation?.(s.file, s.line); setTimeout(() => onReveal?.(s.line), 60); }} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') { onOpenLocation?.(s.file, s.line); onReveal?.(s.line); } }}>
                <td className="muted">{s.n}</td>
                <td>{multiFile ? `${s.file.split('/').pop()}:` : ''}{s.line}</td>
                <td className="dry-code" style={{ paddingLeft: 6 + (s.depth - 1) * 12 }} title={`${s.fn}()`}><code>{s.code}</code></td>
                {cols.map((c) => { const v = s.vars[c]; const changed = v !== undefined && prev?.vars[c] !== v; return <td key={c} className={changed ? 'dry-changed' : ''}>{v ?? ''}</td>; })}
                <td className="dry-out">{s.output.replace(/\n$/, '')}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </>}
    </div>
  );
}

export default function DebugPanel({ dbg, lang, program, stdin, onOpenLocation, onReveal }: { dbg: Debugger; lang: string; program: () => Program | null; stdin: string; onOpenLocation?: (file: string, line: number) => void; onReveal?: (line: number) => void }) {
  const st = dbg.state;
  const supported = dbg.support ? Boolean(dbg.support[lang as keyof typeof dbg.support]) : true;
  const running = st?.status === 'running' || st?.status === 'starting';
  const p = dbg.paused;
  const go = (stopOnEntry: boolean) => { const prog = program(); if (!prog) { dbg.setError('The editor is empty - write some code first.'); return; } void dbg.start(prog, stdin, stopOnEntry); };
  // F5 continue / start, F10 step over, F11 step into, Shift+F11 step out, Shift+F5 stop
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!['F5', 'F10', 'F11'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'F5' && e.shiftKey) { dbg.stop(); return; }
      if (e.key === 'F5') { if (p) void dbg.cmd('continue'); else if (!dbg.active) go(false); return; }
      if (!p) { if (!dbg.active && (e.key === 'F10' || e.key === 'F11')) go(true); return; }
      if (e.key === 'F10') void dbg.cmd('next');
      else if (e.key === 'F11') void dbg.cmd(e.shiftKey ? 'stepOut' : 'stepIn');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  const bpCount = Object.values(dbg.bps).reduce((n, l) => n + l.length, 0);

  if (!supported) return (
    <div className="out"><div className="label">DEBUGGER</div>
      <p className="bad">The debugger for {LANG_NAMES[lang] ?? lang} isn't available on this computer.</p>
      <p className="muted">{lang === 'c' || lang === 'cpp' ? 'C and C++ debugging uses lldb (Apple Command Line Tools: run xcode-select --install) or gdb 14 or newer.' : lang === 'java' ? 'Java debugging needs a full JDK with the jdk.jdi module (https://adoptium.net).' : `Install ${LANG_NAMES[lang] ?? lang} and restart ByteRush.`}</p></div>
  );

  return (
    <div className="out dbg">
      <div className="dbg-bar" role="toolbar" aria-label="Debugger controls">
        {!dbg.active
          ? <><button className="primary" onClick={() => go(false)} disabled={dbg.starting} title="Run until the first breakpoint (F5)">{dbg.starting ? 'Starting…' : '🐞 Debug'}</button>
              <button onClick={() => go(true)} disabled={dbg.starting} title="Start and stop at the first line (F11)">⤓ Step in from start</button></>
          : <>
              {p ? <button className="primary" onClick={() => void dbg.cmd('continue')} title="Continue to the next breakpoint (F5)">▶ Continue</button>
                : <button onClick={() => void dbg.cmd('pause')} disabled={!running} title="Pause wherever the program is now">⏸ Pause</button>}
              <button onClick={() => void dbg.cmd('next')} disabled={!p} title="Step over: run this line, stop at the next one (F10)">⤼ Over</button>
              <button onClick={() => void dbg.cmd('stepIn')} disabled={!p} title="Step into the function called on this line (F11)">↓ Into</button>
              <button onClick={() => void dbg.cmd('stepOut')} disabled={!p} title="Step out: finish this function and stop in its caller (Shift+F11)">↑ Out</button>
              <button className="stopbtn" onClick={dbg.stop} title="Stop debugging (Shift+F5)">■ Stop</button>
            </>}
        {dbg.active && <button onClick={() => { dbg.stop(); setTimeout(() => go(false), 50); }} title="Stop and start again">↺ Restart</button>}
      </div>
      <p className="muted small dbg-hint">
        {bpCount ? <>{bpCount} breakpoint{bpCount === 1 ? '' : 's'} · <button className="linkbtn" onClick={dbg.clearAll}>remove all</button> · </> : null}
        Click left of a line number (or press <kbd>F9</kbd>) to add a breakpoint. The Input tab is the program's input.
      </p>
      {dbg.error && <div className="err">{dbg.error}</div>}
      {dbg.compile && <div className="err"><b>Your code couldn't compile yet.</b> {dbg.compile.errors?.slice(0, 3).map((e, i) => <div key={i}>{e.file ? `${e.file} · ` : ''}Line {e.line}: {e.message}</div>)}{!dbg.compile.errors?.length && <pre className="bad">{dbg.compile.stderr}</pre>}</div>}

      {st && (
        <div className={`dbg-status ${p ? 'paused' : st.status}`} role="status">
          {st.status === 'starting' && 'Starting the debugger…'}
          {st.status === 'running' && <span className="pulse">Running… {bpCount ? 'It stops at the next breakpoint.' : 'Press Pause to stop it where it is.'}</span>}
          {p && <>⏸ Paused {REASON[p.reason] ?? ''} · <button className="linkbtn" onClick={() => onOpenLocation?.(p.file, p.line)}>{p.file}:{p.line}</button>{p.message ? <div className="bad small">{p.message}</div> : null}</>}
          {st.status === 'exited' && <>✓ Finished{st.exitCode != null ? ` (exit code ${st.exitCode})` : ''}. {st.message}</>}
          {st.status === 'error' && <span className="bad">{st.message}</span>}
          {st.exception && st.status !== 'paused' && <div className="bad small">{st.exception.message} <button className="linkbtn" onClick={() => onOpenLocation?.(st.exception!.file, st.exception!.line)}>({st.exception.file}:{st.exception.line})</button></div>}
        </div>
      )}

      {p && (
        <div className="dbg-cols">
          <section className="dbg-sec">
            <div className="label">VARIABLES{dbg.frame > 0 && dbg.shownFrame ? ` · in ${dbg.shownFrame.name}()` : ''}</div>
            {dbg.scopes === null ? <div className="skel w60" /> : dbg.scopes.length === 0 ? <p className="muted small">No variables here.</p>
              : dbg.scopes.map((sc) => <div key={sc.name} className="dv-scope"><div className="dv-sname">{sc.name}</div>{sc.vars.length ? sc.vars.map((v, i) => <VarRow key={`${v.name}-${i}`} v={v} dbg={dbg} depth={0} />) : <div className="muted small dv-none">(none yet)</div>}</div>)}
          </section>
          <section className="dbg-sec">
            <div className="label">CALL STACK</div>
            {p.frames.map((f, i) => (
              <button key={i} className={`dbg-frame ${dbg.frame === i ? 'on' : ''}`} onClick={() => { void dbg.selectFrame(i); onOpenLocation?.(f.file, f.line); }}>
                <span>{i === 0 ? '➜ ' : ''}{f.name}()</span><small className="muted">{f.file}:{f.line}</small>
              </button>
            ))}
          </section>
        </div>
      )}

      {(dbg.output || st) && <>
        <div className="label" style={{ marginTop: 10 }}>PROGRAM OUTPUT</div>
        <pre className="dbg-out">{dbg.output || <span className="muted">(nothing printed yet)</span>}</pre>
      </>}
      {!dbg.active && <DryRun lang={lang} program={program} stdin={stdin} onOpenLocation={onOpenLocation} onReveal={onReveal} />}
      {!st && !dbg.compile && !dbg.error && (
        <div className="empty dbg-empty"><div className="big">🐞</div>
          <p>Watch your program run one line at a time: set breakpoints, then press <b>Debug</b>. You'll see every variable, the call stack and the output as it happens.</p>
          <p className="muted small">This is the real {LANG_NAMES[lang] ?? lang} debugger running your program on this computer{lang === 'js' ? ' (with Node.js)' : ''}, with the same time and memory limits as Run.</p></div>
      )}
    </div>
  );
}
