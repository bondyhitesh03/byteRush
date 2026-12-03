import { useCallback, useEffect, useRef, useState } from 'react';
import { runCode, stopRun } from '../services/api';
import type { Language, RunOptions, RunResult } from '../types/run';

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// Running code with a Stop button: every run gets an id and an AbortController. Stop ends the request AND tells the server
// to kill the program at once (so an infinite loop never has to wait for the time limit).
export function useRun() {
  const [running, setRunning] = useState(false);
  const cur = useRef<{ id: string; ac: AbortController } | null>(null);
  useEffect(() => () => { const c = cur.current; if (c) { c.ac.abort(); void stopRun(c.id); } }, []); // leaving the page stops a run

  const run = useCallback(async (language: Language, code: string, stdin = '', opts: Omit<RunOptions, 'signal' | 'runId'> = {}): Promise<RunResult> => {
    const c = { id: newId(), ac: new AbortController() };
    cur.current = c;
    setRunning(true);
    try { return await runCode(language, code, stdin, { ...opts, signal: c.ac.signal, runId: c.id }); }
    finally { if (cur.current === c) { cur.current = null; setRunning(false); } }
  }, []);

  const stop = useCallback(() => {
    const c = cur.current;
    if (!c) return;
    void stopRun(c.id);
    c.ac.abort();
  }, []);

  return { running, run, stop };
}
