import { useCallback, useEffect, useRef, useState } from 'react';
import { debugCommand, debugScopes, debugSupport, pollDebug, startDebug, stopDebug, type DebugScope, type DebugState, type DebugSupport } from '../services/api';
import { getPref, setPref } from '../utils/prefs';
import type { ProjectFile, RunResult } from '../types/run';
import type { Workspace } from './useWorkspace';

let supportCache: Promise<DebugSupport | null> | null = null;
export const getDebugSupport = () => (supportCache ??= debugSupport());

// Breakpoints of one language, per file ("playground" files use their own name), kept in this browser.
function useBreakpoints(lang: string) {
  const key = `byterush-bp-${lang}`;
  const [bps, setBps] = useState<Record<string, number[]>>(() => getPref<Record<string, number[]>>(key, {}));
  useEffect(() => { setBps(getPref<Record<string, number[]>>(key, {})); }, [key]);
  const save = (next: Record<string, number[]>) => { setBps(next); setPref(key, next); };
  const toggle = (file: string, line: number) => {
    const cur = bps[file] ?? [];
    save({ ...bps, [file]: cur.includes(line) ? cur.filter((l) => l !== line) : [...cur, line].sort((a, b) => a - b) });
  };
  const clearAll = () => save({});
  return { bps, toggle, clearAll, setFile: (file: string, lines: number[]) => save({ ...bps, [file]: lines }) };
}

export type Program = { code: string } | { files: ProjectFile[]; entry: string };
export const PLAYGROUND_BP = '(playground)'; // breakpoints of the single-file Playground

// One debug session at a time per editor: start, follow its state (long polling), send commands, stop.
export function useDebugger(lang: string) {
  const { bps, toggle, clearAll, setFile } = useBreakpoints(lang);
  const [state, setState] = useState<DebugState | null>(null);
  const [output, setOutput] = useState('');
  const [compile, setCompile] = useState<RunResult | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [frame, setFrame] = useState(0); // the call-stack frame you are looking at
  const [frameScopes, setFrameScopes] = useState<DebugScope[] | null>(null);
  const [support, setSupport] = useState<DebugSupport | null>(null);
  const live = useRef<{ id: string; ac: AbortController } | null>(null);
  useEffect(() => { void getDebugSupport().then(setSupport); }, []);

  const follow = useCallback(async (first: DebugState) => {
    const ac = new AbortController();
    live.current = { id: first.id, ac };
    let st = first; let out = first.outputEnd;
    setState(first); setOutput(first.output); setFrame(0); setFrameScopes(null);
    while (!ac.signal.aborted && st.status !== 'exited' && st.status !== 'error') {
      const next = await pollDebug(st.id, st.version, out, ac.signal);
      if (ac.signal.aborted) return;
      if (!next) { await new Promise((r) => setTimeout(r, 800)); continue; }
      if (next.output) setOutput((o) => o + next.output);
      out = next.outputEnd;
      if (next.version !== st.version || next.status !== st.status) { setFrame(0); setFrameScopes(null); }
      st = next; setState(next);
    }
    if (live.current?.ac === ac) live.current = null;
  }, []);

  const start = useCallback(async (program: Program, stdin: string, stopOnEntry: boolean) => {
    if (live.current) { live.current.ac.abort(); void stopDebug(live.current.id); live.current = null; }
    setError(''); setCompile(null); setStarting(true); setState(null); setOutput('');
    const breakpoints = 'code' in program
      ? { [PLAYGROUND_BP]: bps[PLAYGROUND_BP] ?? [] }
      : Object.fromEntries(Object.entries(bps).filter(([f, l]) => l.length && program.files.some((x) => x.path === f)));
    const r = await startDebug({ language: lang, ...program, stdin, breakpoints, stopOnEntry });
    setStarting(false);
    if (!r.ok) { setError(r.message); return; }
    if (r.compile) { setCompile(r.compile); return; }
    if (r.state) void follow(r.state);
  }, [bps, lang, follow]);

  const cmd = useCallback(async (op: 'continue' | 'next' | 'stepIn' | 'stepOut' | 'pause') => {
    const s = live.current; if (!s) return;
    const r = await debugCommand(s.id, op);
    if (!r.ok) setError(r.message);
    else setError('');
  }, []);
  const stop = useCallback(() => {
    const s = live.current;
    if (s) { s.ac.abort(); void stopDebug(s.id); live.current = null; }
    setState((st) => (st && st.status !== 'exited' ? { ...st, status: 'exited', paused: null, exitCode: null, message: 'Stopped.' } : st));
  }, []);
  useEffect(() => () => { const s = live.current; if (s) { s.ac.abort(); void stopDebug(s.id); } }, []);

  // Breakpoints added while a session runs take effect at once.
  const toggleBreakpoint = (file: string, line: number) => {
    toggle(file, line);
    const s = live.current;
    if (s) { const cur = bps[file] ?? []; const next = cur.includes(line) ? cur.filter((l) => l !== line) : [...cur, line]; void debugCommand(s.id, 'breakpoints', { file, lines: next }); }
  };
  const selectFrame = async (i: number) => {
    setFrame(i);
    if (i === 0 || !live.current) { setFrameScopes(null); return; }
    setFrameScopes(await debugScopes(live.current.id, i));
  };

  const active = Boolean(state && (state.status === 'running' || state.status === 'paused' || state.status === 'starting'));
  const paused = state?.status === 'paused' ? state.paused : null;
  const shownFrame = paused?.frames[frame] ?? null;
  return { support, bps, toggleBreakpoint, clearAll, setFile, state, output, compile, error, setError, starting, active, paused, frame, shownFrame, scopes: frame === 0 ? paused?.scopes ?? [] : frameScopes, selectFrame, start, cmd, stop, sessionId: () => live.current?.id ?? null };
}
export type Debugger = ReturnType<typeof useDebugger>;

// Connects a debugger to a workspace editor: breakpoints of the file on screen, the paused line, and following the
// program into other files of a project.
export function useDebugEditor(dbg: Debugger, ws: Workspace) {
  const file = ws.project ? ws.active : PLAYGROUND_BP;
  const f = dbg.shownFrame;
  const debugLine = f && (ws.project ? f.file === ws.active : true) ? f.line : null;
  const pausedFile = dbg.shownFrame?.file;
  useEffect(() => { if (ws.project && pausedFile && pausedFile !== ws.active && ws.project.files[pausedFile]) ws.openFile(pausedFile); }, [pausedFile, dbg.state?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const program = (): Program | null => { const files = ws.runFiles(); if (files) return files; return ws.code.trim() ? { code: ws.code } : null; };
  return {
    editorProps: { breakpoints: dbg.bps[file] ?? [], onToggleBreakpoint: (l: number) => dbg.toggleBreakpoint(file, l), debugLine },
    program,
    openLocation: (path: string) => { if (ws.project && ws.project.files[path]) ws.openFile(path); },
  };
}
