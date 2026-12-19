import { useCallback, useEffect, useRef, useState } from 'react';
import { intelAnalyze, intelStatus, type IntelModel, type IntelStatus } from '../services/api';
import { intelStore } from '../utils/intel';
import { usePref } from '../utils/prefs';

export const DEFAULT_EXCLUDES = ['node_modules', '.git', 'dist', 'build', 'out', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv', 'env', '.cache', '.next', 'coverage', '.idea', '.vscode', '.gradle', '.pytest_cache', '.mypy_cache'];
export type IntelState = 'none' | 'analysing' | 'done' | 'changed' | 'failed';

// Drives Project Intelligence for the open project: loads the saved analysis, notices changes (after saves and file
// operations, debounced) and re-analyses only what changed when automatic analysis is on.
export function useIntel(project: string | undefined, changeSignal: string) {
  const [model, setModel] = useState<IntelModel | undefined>(() => intelStore.get(project));
  const [state, setState] = useState<IntelState>('none');
  const [error, setError] = useState('');
  const [changed, setChanged] = useState<IntelStatus['changed']>([]);
  const [auto, setAuto] = usePref<boolean>('byterush-intel-auto', true);
  const [excludes, setExcludes] = usePref<string[]>('byterush-intel-exclude', DEFAULT_EXCLUDES);
  const busy = useRef(false);
  const cur = useRef(project); cur.current = project;

  const analyse = useCallback(async (force = false) => {
    if (!project || busy.current) return;
    busy.current = true; setState('analysing'); setError('');
    const r = await intelAnalyze(project, excludes, force);
    busy.current = false;
    if (cur.current !== project) return;
    if (!r.ok) { setState('failed'); setError(r.message); return; }
    setModel(r.model); intelStore.set(project, r.model); setChanged([]); setState('done');
  }, [project, excludes]);

  // Is the saved analysis still right? (A quick look at file sizes and times on the server, no parsing.)
  const check = useCallback(async (allowAuto: boolean) => {
    if (!project || busy.current) return;
    const s = await intelStatus(project, excludes);
    if (!s.ok || cur.current !== project) return;
    if (!s.analysed) { setState((st) => (st === 'analysing' ? st : 'none')); return; }
    const loaded = Boolean(intelStore.get(project));
    if (!loaded && (s.upToDate || auto)) { await analyse(false); return; } // up to date: the server returns its saved result without parsing
    if (s.upToDate) { setState('done'); setChanged([]); return; }
    setChanged(s.changed);
    if (allowAuto && auto) await analyse(false); else setState('changed');
  }, [project, excludes, auto, analyse]);

  useEffect(() => { setModel(intelStore.get(project)); setState('none'); setChanged([]); setError(''); if (project) void check(false); }, [project]); // eslint-disable-line react-hooks/exhaustive-deps
  // After saves, new files, renames, moves or deletes: look again 1.5 s after things settle.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!project || !model) return;
    const t = setTimeout(() => void check(true), 1500);
    return () => clearTimeout(t);
  }, [changeSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (model && project) void analyse(false); }, [excludes.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  return { model, state, error, changed, auto, setAuto, excludes, setExcludes, analyse, check };
}
export type IntelHook = ReturnType<typeof useIntel>;
