import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createProject, deleteProject, deleteProjectPath, getProject, importProjectFiles, listProjects, makeProjectFolder, moveProjectPath, saveProjectFile, updateProject, type Project, type ProjectSummary } from '../services/api';
import { PREF, getPref, setPref, usePref } from '../utils/prefs';
import { LANGS, type QLang } from '../utils/languages';
import type { CompileError, ProjectFile } from '../types/run';

export interface WsFile { saved: string; content: string; binary?: boolean }
export interface OpenProject { name: string; main: string; files: Record<string, WsFile>; folders: string[]; tabs: string[]; active: string; git: boolean }

const EXT_LANG: [RegExp, string][] = [[/\.java$/, 'java'], [/\.py$/, 'python'], [/\.(c|h)$/, 'c'], [/\.(cc|cpp|cxx|hpp|hh)$/, 'cpp'], [/\.(js|mjs|cjs)$/, 'javascript'], [/\.json$/, 'json'], [/\.md$/, 'markdown'], [/\.(html|htm)$/, 'html'], [/\.css$/, 'css'], [/\.(xml)$/, 'xml'], [/\.(ya?ml)$/, 'yaml'], [/\.sh$/, 'shell']];
export const monacoLangFor = (path: string, fallback: string) => EXT_LANG.find(([re]) => re.test(path))?.[1] ?? (/\.[^/]+$/.test(path) ? 'plaintext' : fallback);
const base = (p: string) => p.split('/').pop() ?? p;
const lastKey = (lang: QLang) => `byterush-project-${lang}`;
export const EXPLORER_PREF = 'byterush-explorer';

// The files a new project starts with: your current playground code as the main file.
export function starterFiles(lang: QLang, code: string): { files: ProjectFile[]; main: string } {
  const main = LANGS[lang].file === 'script.js' ? 'main.js' : LANGS[lang].file;
  return { files: [{ path: main, content: code || LANGS[lang].starter }], main };
}

function fromServer(p: Project, keep?: OpenProject | null): OpenProject {
  const files: Record<string, WsFile> = {};
  for (const f of p.files) {
    const old = keep?.files[f.path];
    files[f.path] = f.binary ? { saved: '', content: '', binary: true } : { saved: f.content ?? '', content: old && old.content !== old.saved ? old.content : f.content ?? '' };
  }
  const tabs = (keep?.tabs ?? []).filter((t) => files[t] && !files[t].binary);
  const active = keep?.active && files[keep.active] && !files[keep.active].binary ? keep.active : (p.main && files[p.main] ? p.main : Object.keys(files).find((k) => !files[k].binary) ?? '');
  if (active && !tabs.includes(active)) tabs.push(active);
  return { name: p.name, main: p.main, files, folders: p.folders, tabs, active, git: p.git };
}

// One editor area that shows either the single-file Playground or a project with several files (explorer + tabs).
export function useWorkspace({ lang, code, setCode, enabled }: { lang: QLang; code: string; setCode: (v: string) => void; enabled: boolean }) {
  const [project, setProject] = useState<OpenProject | null>(null);
  const [explorer, setExplorerPref] = usePref<boolean>(EXPLORER_PREF, false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [autoSave] = usePref(PREF.autoSave, true);
  const ref = useRef(project); ref.current = project;

  const refreshList = useCallback(async () => { const r = await listProjects(); if (Array.isArray(r)) setProjects(r); else setError(r.message); }, []);
  const remember = (p: OpenProject | null) => setPref(lastKey(lang), p ? { name: p.name, tabs: p.tabs, active: p.active } : null);

  const open = useCallback(async (name: string, view?: { tabs?: string[]; active?: string }) => {
    setError('');
    const r = await getProject(name);
    if (!r.ok) { setError(r.message); if (r.code !== 'network') setPref(lastKey(lang), null); return false; }
    const p = fromServer(r.project, view ? { name, main: '', files: {}, folders: [], tabs: view.tabs ?? [], active: view.active ?? '', git: false } : null);
    setProject(p); remember(p);
    return true;
  }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reopen the project you had open last time in this language.
  useEffect(() => {
    if (!enabled) return;
    void refreshList();
    const last = getPref<{ name: string; tabs: string[]; active: string } | null>(lastKey(lang), null);
    if (last?.name) void open(last.name, last);
  }, [lang, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { setProject(null); remember(null); };
  const update = (fn: (p: OpenProject) => OpenProject) => setProject((p) => { if (!p) return p; const n = fn(p); remember(n); return n; });

  // ---- editing ----
  const active = project?.active ?? '';
  const curCode = project ? project.files[active]?.content ?? '' : code;
  const setCurCode = (v: string) => { if (!ref.current) { setCode(v); return; } update((p) => (p.files[p.active] ? { ...p, files: { ...p.files, [p.active]: { ...p.files[p.active], content: v } } } : p)); };
  const dirty = useMemo(() => (project ? Object.entries(project.files).filter(([, f]) => !f.binary && f.content !== f.saved).map(([k]) => k) : []), [project]);

  const saveFile = useCallback(async (path: string) => {
    const p = ref.current; const f = p?.files[path];
    if (!p || !f || f.binary || f.content === f.saved) return true;
    const content = f.content;
    const r = await saveProjectFile(p.name, path, content);
    if (!r.ok) { setError(r.message); return false; }
    setProject((cur) => (cur && cur.name === p.name && cur.files[path] ? { ...cur, files: { ...cur.files, [path]: { ...cur.files[path], saved: content } } } : cur));
    return true;
  }, []);
  const saveAll = useCallback(async () => {
    const p = ref.current; if (!p) return true;
    setSaving(true);
    let ok = true;
    for (const [k, f] of Object.entries(p.files)) if (!f.binary && f.content !== f.saved) ok = (await saveFile(k)) && ok;
    setSaving(false);
    return ok;
  }, [saveFile]);
  // Auto-save: shortly after you stop typing.
  useEffect(() => {
    if (!autoSave || !dirty.length) return;
    const id = setTimeout(() => void saveAll(), 900);
    return () => clearTimeout(id);
  }, [autoSave, dirty.join('|'), curCode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Warn before closing the window with unsaved project files.
  useEffect(() => {
    if (!dirty.length) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [dirty.length]);

  // ---- tabs ----
  const openFile = (path: string) => update((p) => (p.files[path] && !p.files[path].binary ? { ...p, active: path, tabs: p.tabs.includes(path) ? p.tabs : [...p.tabs, path] } : p));
  const closeTab = async (path: string) => {
    const p = ref.current; if (!p) return;
    const f = p.files[path];
    if (f && f.content !== f.saved && !window.confirm(`${base(path)} has unsaved changes. Save them before closing?`)) {
      update((x) => ({ ...x, files: { ...x.files, [path]: { ...x.files[path], content: x.files[path].saved } } }));
    } else if (f && f.content !== f.saved) await saveFile(path);
    update((x) => { const tabs = x.tabs.filter((t) => t !== path); return { ...x, tabs, active: x.active === path ? tabs[tabs.length - 1] ?? '' : x.active }; });
  };

  // ---- files and folders ----
  const reload = async (name: string) => { const r = await getProject(name); if (r.ok) setProject((cur) => { const n = fromServer(r.project, cur); remember(n); return n; }); else setError(r.message); };
  const act = async (fn: () => Promise<{ ok: boolean; message?: string }>, after?: () => Promise<void> | void) => {
    setError('');
    const r = await fn();
    if (!r.ok) { setError(r.message ?? 'Something went wrong.'); return false; }
    await after?.();
    return true;
  };
  const createFile = async (path: string, content = '') => {
    const p = ref.current; if (!p) return false;
    if (p.files[path]) { setError(`"${path}" already exists.`); return false; }
    return act(() => saveProjectFile(p.name, path, content), async () => { await reload(p.name); openFile(path); });
  };
  const createFolder = async (path: string) => { const p = ref.current; if (!p) return false; return act(() => makeProjectFolder(p.name, path), () => reload(p.name)); };
  const movePath = async (from: string, to: string) => {
    const p = ref.current; if (!p) return false;
    await saveAll();
    const ok = await act(() => moveProjectPath(p.name, from, to));
    if (!ok) return false;
    // keep open tabs pointing at the moved files
    update((x) => {
      const ren = (k: string) => (k === from ? to : k.startsWith(from + '/') ? to + k.slice(from.length) : k);
      const files: Record<string, WsFile> = {};
      for (const [k, f] of Object.entries(x.files)) files[ren(k)] = f;
      return { ...x, files, tabs: x.tabs.map(ren), active: ren(x.active), main: ren(x.main) };
    });
    await reload(p.name);
    return true;
  };
  const removePath = async (path: string) => {
    const p = ref.current; if (!p) return false;
    const ok = await act(() => deleteProjectPath(p.name, path));
    if (!ok) return false;
    update((x) => {
      const gone = (k: string) => k === path || k.startsWith(path + '/');
      const files = Object.fromEntries(Object.entries(x.files).filter(([k]) => !gone(k)));
      const tabs = x.tabs.filter((t) => !gone(t));
      return { ...x, files, tabs, active: gone(x.active) ? tabs[tabs.length - 1] ?? '' : x.active };
    });
    await reload(p.name);
    return true;
  };
  const setMain = async (path: string) => { const p = ref.current; if (!p) return false; return act(() => updateProject(p.name, { main: path }), () => update((x) => ({ ...x, main: path }))); };

  // ---- projects ----
  const newProject = async (name: string, files: ProjectFile[], main: string) => {
    setError('');
    const r = await createProject(name, files, main);
    if (!r.ok) { setError(r.message); return false; }
    const p = fromServer(r.project); setProject(p); remember(p); void refreshList();
    return true;
  };
  const renameProject = async (newName: string) => {
    const p = ref.current; if (!p) return false;
    await saveAll();
    const r = await updateProject(p.name, { newName });
    if (!r.ok) { setError(r.message); return false; }
    const n = fromServer(r.project, p); setProject(n); remember(n); void refreshList();
    return true;
  };
  const removeProject = async () => {
    const p = ref.current; if (!p) return false;
    const r = await deleteProject(p.name);
    if (!r.ok) { setError(r.message); return false; }
    close(); void refreshList();
    return true;
  };
  const importInto = async (files: ProjectFile[]) => {
    const p = ref.current; if (!p) return false;
    const r = await importProjectFiles(p.name, files);
    if (!r.ok) { setError(r.message); return false; }
    setProject((cur) => { const n = fromServer(r.project, cur); remember(n); return n; });
    return true;
  };

  // ---- running ----
  const runFiles = (): { files: ProjectFile[]; entry: string } | null => {
    const p = ref.current;
    if (!p) return null;
    return { files: Object.entries(p.files).filter(([, f]) => !f.binary).map(([path, f]) => ({ path, content: f.content })), entry: p.main || p.active };
  };
  // Compiler errors for the file on screen (a project's errors carry the file they belong to).
  const errorsFor = (errors: CompileError[] | undefined): CompileError[] => {
    const list = errors ?? [];
    if (!project) return list;
    return list.filter((e) => !e.file || e.file === active || active.endsWith('/' + e.file) || base(active) === e.file);
  };

  const setExplorer = (on: boolean) => { setExplorerPref(on); if (on) void refreshList(); };
  return {
    project, projects, explorer, setExplorer, error, setError, saving, dirty,
    code: curCode, setCode: setCurCode, active,
    editorKey: project ? `project:${project.name}:${active}` : 'playground',
    modelPath: project ? `byterush/${lang}/${project.name}/${active}` : undefined,
    monacoLang: project ? monacoLangFor(active, LANGS[lang].monaco) : LANGS[lang].monaco,
    open, close, refreshList, reloadFromDisk: () => (ref.current ? reload(ref.current.name) : Promise.resolve()), openFile, closeTab, saveFile, saveAll, createFile, createFolder, movePath, removePath, setMain,
    newProject, renameProject, removeProject, importInto, runFiles, errorsFor,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
