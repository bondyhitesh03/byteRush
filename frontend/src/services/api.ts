import type { Language, RunOptions, RunResult } from '../types/run';
import { getPref } from '../utils/prefs';
import type { Entry, HistoryItem } from '../types/question';
import { clientId, getKey, getModel } from '../utils/clientStore';

// Every request carries this browser's id (separate history per visitor) and, in public mode, the visitor's own key.
let apiLanguage = 'java';
// Questions, history, the notebook and grading are kept separately per language: the server reads this header.
export const setApiLanguage = (lang: string): void => { apiLanguage = lang; };

function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const h = new Headers(init.headers);
  h.set('x-language', apiLanguage);
  h.set('x-client-id', clientId());
  const key = getKey();
  if (key) h.set('x-ai-key', key);
  const model = getModel();
  if (model) h.set('x-ai-model', model);
  return fetch(input, { ...init, headers: h });
}
export async function getHealth(): Promise<{ publicMode: boolean; persistent: boolean; canQuit: boolean }> {
  try { const d = await (await fetch('/api/health')).json(); return { publicMode: Boolean(d.publicMode), persistent: d.persistent !== false, canQuit: d.canQuit === true }; } catch { return { publicMode: false, persistent: true, canQuit: false }; }
}
// Stops ByteRush's background server (only when a launcher started it).
export async function quitApp(): Promise<boolean> {
  try { return (await fetch('/api/app/quit', { method: 'POST', headers: { 'x-byterush': 'quit' } })).ok; } catch { return false; }
}

const OFFLINE = "Can't reach ByteRush's server. Is ByteRush still running? Try opening it again.";

// The run time limit chosen in Settings → Running code (seconds). The server clamps it.
export const RUN_LIMIT_PREF = 'byterush-run-limit';
export const runLimit = (): number => getPref<number>(RUN_LIMIT_PREF, 5);
const STOPPED: RunResult = { status: 'cancelled', stdout: '', stderr: 'Stopped. You pressed Stop before the program finished.' };
const aborted = (e: unknown, signal?: AbortSignal) => Boolean(signal?.aborted) || (e instanceof DOMException && e.name === 'AbortError');

export async function runCode(language: Language, code: string, stdin = '', opts: RunOptions = {}): Promise<RunResult> {
  try {
    const body = { language, stdin, timeLimit: runLimit(), runId: opts.runId, ...(opts.files ? { files: opts.files, entry: opts.entry } : { code }) };
    const res = await apiFetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: opts.signal });
    return (await res.json()) as RunResult;
  } catch (e) {
    return aborted(e, opts.signal) ? STOPPED : { status: 'error', message: OFFLINE };
  }
}
// Runs one program against many inputs (the test-case generator). One result per input.
export interface CaseResult { status: 'ok' | 'runtime_error' | 'timeout'; stdout: string; stderr: string; timeMs?: number }
export type CasesResult = { status: 'ok'; results: CaseResult[] } | { status: 'compile_error'; stderr: string; errors?: RunResult['errors'] } | { status: 'unavailable' | 'cancelled' | 'error'; message?: string };
export async function runCases(language: Language, code: string, inputs: string[], opts: RunOptions = {}): Promise<CasesResult> {
  try {
    const body = { language, inputs, timeLimit: runLimit(), runId: opts.runId, ...(opts.files ? { files: opts.files, entry: opts.entry } : { code }) };
    const res = await apiFetch('/api/run/cases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: opts.signal });
    return (await res.json()) as CasesResult;
  } catch (e) {
    return aborted(e, opts.signal) ? { status: 'cancelled' } : { status: 'error', message: OFFLINE };
  }
}
export async function stopRun(runId: string): Promise<void> {
  try { await apiFetch('/api/run/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId }) }); } catch { /* the abort already ended it */ }
}

// ---- Questions (each call = at most one AI request; repeats are served from history) ----
export type EntryResult = { ok: true; entry: Entry; cached: boolean } | { ok: false; message: string; code?: string };

async function postQuestion(path: string, question: string, force: boolean): Promise<EntryResult> {
  try {
    const res = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, force }) });
    const data = await res.json();
    return data.status === 'ok' ? { ok: true, entry: data.entry as Entry, cached: Boolean(data.cached) } : { ok: false, message: data.message ?? 'Something went wrong.', code: data.code };
  } catch {
    return { ok: false, message: OFFLINE, code: 'network' };
  }
}
export const solveQuestion = (question: string, force = false) => postQuestion('/api/question/solve', question, force);
export const findSimilar = (question: string, force = false) => postQuestion('/api/question/related', question, force);

// ---- History ----
export async function listHistory(): Promise<HistoryItem[]> {
  try { const d = await (await apiFetch('/api/history')).json(); return (d.items ?? []) as HistoryItem[]; } catch { return []; }
}
export async function getEntry(id: string): Promise<Entry | null> {
  try { const d = await (await apiFetch(`/api/history/${id}`)).json(); return d.status === 'ok' ? (d.entry as Entry) : null; } catch { return null; }
}
export async function deleteEntry(id: string): Promise<void> {
  try { await apiFetch(`/api/history/${id}`, { method: 'DELETE' }); } catch { /* ignore */ }
}

// ---- Settings ----
export interface AiSettings { publicMode?: boolean; provider: string; model: string; defaultModel: string; hasKey: boolean; keyHint: string; source: 'settings' | 'env' | null }
export interface ActionResult { ok: boolean; message: string }

async function call(method: string, path: string, body?: unknown): Promise<ActionResult & { data: Record<string, unknown> }> {
  try {
    const res = await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.status !== 'error', message: (data.message as string) ?? (res.ok ? 'Done.' : 'Something went wrong.'), data };
  } catch {
    return { ok: false, message: OFFLINE, data: {} };
  }
}
export async function getSettings(): Promise<AiSettings | null> { const r = await call('GET', '/api/settings'); return r.ok ? (r.data as unknown as AiSettings) : null; }
export const saveKey = (key: string) => call('PUT', '/api/settings/key', { key });
export const removeKey = () => call('DELETE', '/api/settings/key');
export const saveModel = (model: string) => call('PUT', '/api/settings/model', { model });
export const testKey = () => call('POST', '/api/settings/test');

// ---- Code analysis ----
import type { Analysis } from '../types/analysis';
export async function analyzeCode(code: string): Promise<{ ok: true; analysis: Analysis } | { ok: false; message: string; code?: string }> {
  try {
    const res = await apiFetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    const data = await res.json();
    return data.status === 'ok' ? { ok: true, analysis: data.analysis as Analysis } : { ok: false, message: data.message ?? 'Something went wrong.', code: data.code };
  } catch {
    return { ok: false, message: OFFLINE, code: 'network' };
  }
}

// ---- Grading, coach, trace, stats ----
import type { Attempt, Coach, Compare, FinalScore, GradeResult, Stats, Trace } from '../types/practice';
type Fail = { ok: false; message: string; code?: string };

async function req(method: string, path: string, body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | Fail> {
  try {
    const res = await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return data.status === 'ok' ? { ok: true, data } : { ok: false, message: data.message ?? 'Something went wrong.', code: data.code };
  } catch {
    return { ok: false, message: OFFLINE, code: 'network' };
  }
}

export async function gradeCode(question: string, code: string): Promise<({ ok: true } & GradeResult) | Fail> {
  const r = await req('POST', '/api/grade', { question, code });
  return r.ok ? { ok: true, ...(r.data as unknown as GradeResult) } : r;
}
export async function finalizeScore(question: string, attemptId: string, efficiency: number, quality: number): Promise<({ ok: true } & Pick<FinalScore, 'score' | 'correctness' | 'efficiency' | 'quality'>) | Fail> {
  const r = await req('POST', '/api/grade/score', { question, attemptId, efficiency, quality });
  return r.ok ? { ok: true, score: r.data.score as number, correctness: r.data.correctness as number, efficiency: r.data.efficiency as number, quality: r.data.quality as number } : r;
}
export async function coachError(code: string, error: string, kind: string, language = 'java'): Promise<{ ok: true; coach: Coach } | Fail> {
  const r = await req('POST', '/api/coach', { code, error, kind, language });
  return r.ok ? { ok: true, coach: r.data.coach as Coach } : r;
}
export async function traceCode(code: string, stdin: string): Promise<{ ok: true; trace: Trace } | Fail> {
  const r = await req('POST', '/api/trace', { code, stdin });
  return r.ok ? { ok: true, trace: r.data.trace as Trace } : r;
}
export async function getStats(): Promise<Stats | null> {
  const r = await req('GET', '/api/stats');
  return r.ok ? (r.data as unknown as Stats) : null;
}
export async function getAttempts(entryId: string): Promise<Attempt[]> {
  const r = await req('GET', `/api/attempts/${entryId}`);
  return r.ok ? (r.data.attempts as Attempt[]) : [];
}
export async function compareAttempts(entryId: string, aId: string, bId: string): Promise<{ ok: true; compare: Compare } | Fail> {
  const r = await req('POST', '/api/compare', { entryId, aId, bId });
  return r.ok ? { ok: true, compare: r.data.compare as Compare } : r;
}

// ---- Notebook ----
import type { Folder, Note, NoteSummary } from '../types/notebook';
export type NoteResult = { ok: true; note: Note; cached: boolean } | Fail;

const asNote = (r: Awaited<ReturnType<typeof req>>): NoteResult => (r.ok ? { ok: true, note: r.data.note as Note, cached: Boolean(r.data.cached) } : r);
export async function listNotes(): Promise<{ items: NoteSummary[]; folders: Folder[] }> {
  const r = await req('GET', '/api/notebook');
  return r.ok ? { items: r.data.items as NoteSummary[], folders: r.data.folders as Folder[] } : { items: [], folders: [{ id: 'general', name: 'General', builtin: true }] };
}
export async function getNote(id: string): Promise<Note | null> {
  const r = await req('GET', `/api/notebook/${id}`);
  return r.ok ? (r.data.note as Note) : null;
}
export const createNote = async (question: string, code: string, stdin: string, folderId = 'general', starred = false): Promise<NoteResult> =>
  asNote(await req('POST', '/api/notebook', { question, code, stdin, folderId, starred }));
export const updateNote = async (id: string, question: string, code: string, stdin: string): Promise<NoteResult> => asNote(await req('PUT', `/api/notebook/${id}`, { question, code, stdin }));
export async function deleteNote(id: string): Promise<boolean> { return (await req('DELETE', `/api/notebook/${id}`)).ok; }
export const analyzeNote = async (id: string, force = false): Promise<NoteResult> => asNote(await req('POST', `/api/notebook/${id}/analyze`, { force }));
export const similarNotes = async (id: string, force = false): Promise<NoteResult> => asNote(await req('POST', `/api/notebook/${id}/similar`, { force }));

// Folders and the important (star) mark
export const setNoteMeta = async (id: string, meta: { folderId?: string; starred?: boolean }): Promise<NoteResult> => asNote(await req('PATCH', `/api/notebook/${id}/meta`, meta));
export async function createFolder(name: string): Promise<{ ok: true; folder: Folder } | Fail> {
  const r = await req('POST', '/api/notebook/folders', { name });
  return r.ok ? { ok: true, folder: r.data.folder as Folder } : r;
}
export async function renameFolder(id: string, name: string): Promise<{ ok: true; folder: Folder } | Fail> {
  const r = await req('PUT', `/api/notebook/folders/${id}`, { name });
  return r.ok ? { ok: true, folder: r.data.folder as Folder } : r;
}
export async function deleteFolder(id: string): Promise<{ ok: true; moved: number } | Fail> {
  const r = await req('DELETE', `/api/notebook/folders/${id}`);
  return r.ok ? { ok: true, moved: Number(r.data.moved) || 0 } : r;
}

// ---- Photo of a question ----
export async function readQuestionImage(image: string): Promise<{ ok: true; question: string; note: string } | { ok: false; message: string; code?: string }> {
  try {
    const res = await apiFetch('/api/question/read-image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image }) });
    const data = await res.json();
    return data.status === 'ok' ? { ok: true, question: data.question as string, note: (data.note as string) ?? '' } : { ok: false, message: data.message ?? 'Something went wrong.', code: data.code };
  } catch {
    return { ok: false, message: OFFLINE, code: 'network' };
  }
}

// ---- Notes (a title, some text and a code template) ----
import type { MyNote, MyNoteFields, MyNoteSummary, NoteLink } from '../types/notes';
export async function listMyNotes(): Promise<MyNoteSummary[]> {
  const r = await req('GET', '/api/notes');
  return r.ok ? (r.data.items as MyNoteSummary[]) : [];
}
// The notes tied to one Questions entry or Notebook page (newest first).
export async function listLinkedNotes(kind: NoteLink['kind'], id: string): Promise<MyNoteSummary[]> {
  const r = await req('GET', `/api/notes?kind=${kind}&id=${encodeURIComponent(id)}`);
  return r.ok ? (r.data.items as MyNoteSummary[]) : [];
}
export async function getMyNote(id: string): Promise<MyNote | null> {
  const r = await req('GET', `/api/notes/${id}`);
  return r.ok ? (r.data.note as MyNote) : null;
}
export async function createMyNote(f: MyNoteFields): Promise<{ ok: true; note: MyNote } | Fail> {
  const r = await req('POST', '/api/notes', f);
  return r.ok ? { ok: true, note: r.data.note as MyNote } : r;
}
export async function saveMyNote(id: string, f: MyNoteFields): Promise<{ ok: true; note: MyNote } | Fail> {
  const r = await req('PUT', `/api/notes/${id}`, f);
  return r.ok ? { ok: true, note: r.data.note as MyNote } : r;
}
export async function deleteMyNote(id: string): Promise<boolean> { return (await req('DELETE', `/api/notes/${id}`)).ok; }

// ---- Translate code between languages (one AI request) ----
export async function translateCode(code: string, from: string, to: string): Promise<{ ok: true; code: string; notes: string[] } | Fail> {
  const r = await req('POST', '/api/translate', { code, from, to });
  return r.ok ? { ok: true, code: String(r.data.code ?? ''), notes: (r.data.notes as string[]) ?? [] } : r;
}

// ---- Is a newer version on GitHub? (desktop app only) ----
export interface UpdateInfo { supported: boolean; current?: string; latest?: string; newer?: boolean; url?: string; publishedAt?: string }
export async function checkUpdate(force: boolean): Promise<{ ok: true; info: UpdateInfo } | Fail> {
  const r = await req('GET', `/api/update${force ? '?force=1' : ''}`);
  return r.ok ? { ok: true, info: r.data as unknown as UpdateInfo } : r;
}

// ---- Backup and restore (Settings → Backup & restore) ----
export interface Backup { format: 'byterush-backup'; version: 1; createdAt: string; appVersion?: string; docs: { kind: string; lang: string; data: unknown }[]; client: Record<string, string>; projects: { lang: string; name: string; main: string; files: { path: string; content: string }[] }[] }
export async function getBackup(): Promise<{ ok: true; backup: Backup } | Fail> {
  const r = await req('GET', '/api/userdata/backup');
  return r.ok ? { ok: true, backup: r.data.backup as Backup } : r;
}
export async function restoreBackup(backup: Backup): Promise<{ ok: true; docs: number; projects: number; skipped: string[]; safetyCopy: string } | Fail> {
  const r = await req('POST', '/api/userdata/restore', { backup });
  return r.ok ? { ok: true, docs: Number(r.data.docs) || 0, projects: Number(r.data.projects) || 0, skipped: (r.data.skipped as string[]) ?? [], safetyCopy: String(r.data.safetyCopy ?? '') } : r;
}
export interface AutoBackup { name: string; size: number; createdAt: string }
export async function listAutoBackups(): Promise<{ items: AutoBackup[]; folder: string }> {
  const r = await req('GET', '/api/userdata/auto-backups');
  return r.ok ? { items: r.data.items as AutoBackup[], folder: String(r.data.folder ?? '') } : { items: [], folder: '' };
}
export async function getAutoBackup(name: string): Promise<Backup | null> {
  const r = await req('GET', `/api/userdata/auto-backups/${encodeURIComponent(name)}`);
  return r.ok ? (r.data.backup as Backup) : null;
}

// ---- Code history (checkpoints) ----
export interface Snapshot { id: string; key: string; name: string; auto: boolean; reason: string; createdAt: string; size: number; lines: number; code?: string }
export async function listSnapshots(key: string): Promise<Snapshot[]> {
  const r = await req('GET', `/api/snapshots?key=${encodeURIComponent(key)}`);
  return r.ok ? (r.data.items as Snapshot[]) : [];
}
export async function getSnapshot(id: string): Promise<Snapshot | null> {
  const r = await req('GET', `/api/snapshots/${id}`);
  return r.ok ? (r.data.snapshot as Snapshot) : null;
}
export async function saveSnapshot(key: string, code: string, reason: string, name = ''): Promise<{ ok: true; snapshot: Snapshot; skipped: boolean } | Fail> {
  const r = await req('POST', '/api/snapshots', { key, code, reason, name });
  return r.ok ? { ok: true, snapshot: r.data.snapshot as Snapshot, skipped: Boolean(r.data.skipped) } : r;
}
export const renameSnapshot = async (id: string, name: string) => (await req('PATCH', `/api/snapshots/${id}`, { name })).ok;
export const deleteSnapshot = async (id: string) => (await req('DELETE', `/api/snapshots/${id}`)).ok;

// ---- Projects with several files (desktop / local mode) ----
export interface ProjectSummary { name: string; main: string; createdAt: string; updatedAt: string; git: boolean }
export interface ProjectFileInfo { path: string; size: number; content?: string; binary?: boolean; mtime?: string }
export interface Project { name: string; main: string; files: ProjectFileInfo[]; folders: string[]; git: boolean }
export interface SearchMatch { path: string; line: number; column: number; text: string }
const P = (name: string) => `/api/projects/${encodeURIComponent(name)}`;
export async function listProjects(): Promise<ProjectSummary[] | Fail> {
  const r = await req('GET', '/api/projects');
  return r.ok ? (r.data.items as ProjectSummary[]) : r;
}
export async function getProject(name: string): Promise<{ ok: true; project: Project } | Fail> {
  const r = await req('GET', P(name));
  return r.ok ? { ok: true, project: r.data.project as Project } : r;
}
export async function createProject(name: string, files: { path: string; content: string }[], main: string): Promise<{ ok: true; project: Project } | Fail> {
  const r = await req('POST', '/api/projects', { name, files, main });
  return r.ok ? { ok: true, project: r.data.project as Project } : r;
}
export async function updateProject(name: string, patch: { newName?: string; main?: string }): Promise<{ ok: true; project: Project } | Fail> {
  const r = await req('PATCH', P(name), patch);
  return r.ok ? { ok: true, project: r.data.project as Project } : r;
}
export const deleteProject = async (name: string) => (await req('DELETE', P(name)));
export async function saveProjectFile(name: string, path: string, content: string): Promise<{ ok: true } | Fail> {
  const r = await req('PUT', `${P(name)}/file`, { path, content });
  return r.ok ? { ok: true } : r;
}
export const deleteProjectPath = async (name: string, path: string) => req('DELETE', `${P(name)}/file?path=${encodeURIComponent(path)}`);
export const makeProjectFolder = async (name: string, path: string) => req('POST', `${P(name)}/folder`, { path });
export const moveProjectPath = async (name: string, from: string, to: string) => req('POST', `${P(name)}/move`, { from, to });
export async function importProjectFiles(name: string, files: { path: string; content: string }[]): Promise<{ ok: true; imported: number; project: Project } | Fail> {
  const r = await req('POST', `${P(name)}/import`, { files });
  return r.ok ? { ok: true, imported: Number(r.data.imported) || 0, project: r.data.project as Project } : r;
}
export async function searchProject(name: string, q: string, regex: boolean, caseSensitive: boolean): Promise<{ ok: true; matches: SearchMatch[] } | Fail> {
  const r = await req('GET', `${P(name)}/search?q=${encodeURIComponent(q)}${regex ? '&regex=1' : ''}${caseSensitive ? '&case=1' : ''}`);
  return r.ok ? { ok: true, matches: r.data.matches as SearchMatch[] } : r;
}

// ---- Debugger (desktop / local mode) ----
export interface DebugVar { name: string; value: string; type: string; ref: string | null }
export interface DebugScope { name: string; vars: DebugVar[] }
export interface DebugFrame { name: string; file: string; line: number }
export interface DebugPaused { reason: 'breakpoint' | 'step' | 'pause' | 'entry' | 'exception'; file: string; line: number; frames: DebugFrame[]; scopes: DebugScope[]; message?: string }
export interface DebugState { id: string; lang: string; status: 'starting' | 'running' | 'paused' | 'exited' | 'error'; version: number; paused: DebugPaused | null; exitCode: number | null; message: string; exception: { message: string; file: string; line: number } | null; output: string; outputEnd: number }
export interface DebugSupport { python: boolean; js: boolean; java: boolean; c: boolean; cpp: boolean; cDebugger: string | null }
export async function debugSupport(): Promise<DebugSupport | null> {
  const r = await req('GET', '/api/debug/support');
  return r.ok ? (r.data.support as DebugSupport) : null;
}
export async function startDebug(body: { language: string; code?: string; files?: { path: string; content: string }[]; entry?: string; stdin: string; breakpoints: Record<string, number[]>; stopOnEntry: boolean }): Promise<{ ok: true; state?: DebugState; compile?: RunResult } | Fail> {
  const r = await req('POST', '/api/debug', body);
  return r.ok ? { ok: true, state: r.data.state as DebugState | undefined, compile: r.data.compile as RunResult | undefined } : r;
}
export async function pollDebug(id: string, version: number, out: number, signal?: AbortSignal): Promise<DebugState | null> {
  try {
    const res = await apiFetch(`/api/debug/${id}?v=${version}&out=${out}`, { signal });
    const d = await res.json();
    return d.status === 'ok' ? (d.state as DebugState) : null;
  } catch { return null; }
}
export const debugCommand = async (id: string, op: string, extra: Record<string, unknown> = {}) => req('POST', `/api/debug/${id}/cmd`, { op, ...extra });
export async function debugVars(id: string, ref: string): Promise<DebugVar[]> { const r = await req('GET', `/api/debug/${id}/vars?ref=${encodeURIComponent(ref)}`); return r.ok ? (r.data.vars as DebugVar[]) : []; }
export async function debugScopes(id: string, frame: number): Promise<DebugScope[]> { const r = await req('GET', `/api/debug/${id}/scopes?frame=${frame}`); return r.ok ? (r.data.scopes as DebugScope[]) : []; }
export const stopDebug = async (id: string) => req('DELETE', `/api/debug/${id}`);

// ---- AI helpers on your code (one AI request each, your own key) ----
export type AskMode = 'explain' | 'bugs' | 'optimize' | 'generate' | 'convert' | 'document' | 'tests' | 'question';
export interface AskReply { answer: string; code: string; codeIsNewFile: boolean; suggestedFileName: string }
export async function askAi(body: { mode: AskMode; code: string; selection?: string; question?: string; file?: string; files?: { path: string; content: string }[]; language: string; history?: { role: 'user' | 'assistant'; text: string }[] }, signal?: AbortSignal): Promise<({ ok: true } & AskReply) | Fail> {
  try {
    const res = await apiFetch('/api/ai/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    const d = await res.json();
    return d.status === 'ok' ? { ok: true, answer: d.answer, code: d.code ?? '', codeIsNewFile: Boolean(d.codeIsNewFile), suggestedFileName: d.suggestedFileName ?? '' } : { ok: false, message: d.message ?? 'Something went wrong.', code: d.code };
  } catch (e) { return { ok: false, message: e instanceof DOMException && e.name === 'AbortError' ? 'Cancelled.' : OFFLINE, code: 'network' }; }
}
export interface ReviewComment { line: number; endLine: number; severity: 'info' | 'warning'; category: string; message: string; suggestion: string }
export async function reviewCode(code: string, language: string, file: string): Promise<{ ok: true; summary: string; comments: ReviewComment[] } | Fail> {
  const r = await req('POST', '/api/ai/review', { code, language, file });
  if (!r.ok) return r;
  const rv = r.data.review as { summary: string; comments: ReviewComment[] };
  return { ok: true, summary: rv.summary, comments: rv.comments };
}
export interface GenTest { category: 'normal' | 'edge' | 'boundary' | 'invalid' | 'stress'; name: string; input: string; expected: string; why: string }
export async function generateTests(code: string, language: string, question = ''): Promise<{ ok: true; format: string; tests: GenTest[] } | Fail> {
  const r = await req('POST', '/api/ai/tests', { code, language, question });
  return r.ok ? { ok: true, format: String(r.data.format ?? ''), tests: r.data.tests as GenTest[] } : r;
}
export async function completeCode(prefix: string, suffix: string, language: string, signal?: AbortSignal): Promise<string> {
  try {
    const res = await apiFetch('/api/ai/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, suffix, language }), signal });
    const d = await res.json();
    return d.status === 'ok' ? String(d.completion ?? '') : '';
  } catch { return ''; }
}
export interface DryStep { n: number; file: string; line: number; code: string; fn: string; depth: number; vars: Record<string, string>; output: string }
export async function recordDryRun(body: { language: string; code?: string; files?: { path: string; content: string }[]; entry?: string; stdin: string; maxSteps?: number }): Promise<{ ok: true; steps: DryStep[]; truncated: boolean; output: string; exitCode: number | null; message: string; compile?: RunResult } | Fail> {
  const r = await req('POST', '/api/debug/record', body);
  if (!r.ok) return r;
  if (r.data.compile) return { ok: true, steps: [], truncated: false, output: '', exitCode: null, message: '', compile: r.data.compile as RunResult };
  const t = r.data.trace as { steps: DryStep[]; truncated: boolean; output: string; exitCode: number | null; message: string };
  return { ok: true, ...t };
}

// ---- Git and terminal for projects (desktop / local mode) ----
export interface GitFile { path: string; index: string; worktree: string }
export interface GitStatus { available: boolean; message?: string; repo?: boolean; branch?: string; ahead?: number; behind?: number; files?: GitFile[]; branches?: string[]; log?: { hash: string; author: string; when: string; message: string }[]; remote?: string; upstream?: boolean; hasIdentity?: boolean }
const G = (name: string) => `/api/git/${encodeURIComponent(name)}`;
export async function gitStatus(name: string): Promise<GitStatus | Fail> { const r = await req('GET', `${G(name)}/status`); return r.ok ? (r.data as unknown as GitStatus) : r; }
export const gitAction = (name: string, action: 'init' | 'stage' | 'unstage' | 'discard' | 'commit' | 'branch' | 'remote' | 'push' | 'pull', body: Record<string, unknown> = {}) => req('POST', `${G(name)}/${action}`, body);
export async function gitDiff(name: string, path: string, staged: boolean): Promise<string> { const r = await req('GET', `${G(name)}/diff?path=${encodeURIComponent(path)}${staged ? '&staged=1' : ''}`); return r.ok ? String(r.data.diff ?? '') : ''; }
export interface TermSupport { available: boolean; sandbox: string; message: string }
export async function terminalSupport(): Promise<TermSupport | null> { const r = await req('GET', '/api/terminal/support'); return r.ok ? (r.data as unknown as TermSupport) : null; }
export async function terminalRun(name: string, command: string): Promise<{ ok: true; output: string; exitCode: number | null; timedOut: boolean; truncated: boolean; ms: number } | Fail> {
  const r = await req('POST', `/api/terminal/${encodeURIComponent(name)}/run`, { command });
  return r.ok ? { ok: true, output: String(r.data.output ?? ''), exitCode: r.data.exitCode as number | null, timedOut: Boolean(r.data.timedOut), truncated: Boolean(r.data.truncated), ms: Number(r.data.ms) || 0 } : r;
}

// ---- Project Intelligence (desktop / local mode) ----
export type IntelSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export interface IntelSymbol { id: string; name: string; qual: string; kind: string; line: number; endLine?: number; params?: string[]; returns?: string; parent?: string; scope?: string; bases?: string[]; implements?: string[]; complexity?: number; doc?: string; recursive?: 'direct' | 'mutual'; type?: string; modifiers?: string; definition?: boolean; async?: boolean }
export interface IntelImport { module: string; names?: string[]; bound?: string[]; line: number; kind: 'local' | 'std' | 'external' | 'missing'; resolved?: string; package?: string; system?: boolean }
export interface IntelFile { path: string; lang: string; kind: 'source' | 'header' | 'test' | 'config' | 'doc' | 'asset' | 'other'; size: number; lines: number; entry: boolean; isMain: boolean; doc: string; package?: string;
  imports: IntelImport[]; exports: string[]; symbols: IntelSymbol[]; parseError: { line: number; message: string } | null; structure: string; note: string; compiler?: string;
  purpose: { text: string; from: 'comment' | 'structure' }; counts: { functions: number; classes: number; imports: number; variables: number; issues: number } }
export interface IntelEdge { from: string; to: string; kind: 'import' | 'include' | 'uses'; lines: number[]; names: string[] }
export interface IntelCall { from: string; to: string; file: string; line: number; kind: 'call' | 'creates'; confidence: 'confirmed' | 'inferred' }
export interface IntelIssue { id: string; rule: string; severity: IntelSeverity; file: string; line: number; title: string; message: string; why: string; fix: string; confidence: 'confirmed' | 'likely' | 'possible'; source: string; name?: string; files?: string[]; related?: { file: string; line: number } }
export interface IntelModel { project: string; lang: string; excludes: string[]; analyzedAt: string; fingerprint: string; files: IntelFile[]; folders: string[]; edges: IntelEdge[]; calls: IntelCall[];
  externals: { name: string; kind: 'std' | 'external'; files: string[] }[]; issues: IntelIssue[]; refIndex: Record<string, [string, number][]>;
  capabilities: Record<string, { level: 'full' | 'limited' | 'none'; tool: string; note?: string }>; problems: string[];
  stats: { files: number; sourceFiles: number; symbols: number; dependencies: number; calls: number; externals: number; issues: number; bySeverity: Record<IntelSeverity, number> }; cached?: boolean; reparsed?: number; tookMs?: number }
export interface IntelStatus { analysed: boolean; upToDate: boolean; analyzedAt: string; changed: { path: string; change: 'added' | 'modified' | 'deleted' }[]; files: number }
const I = (name: string) => `/api/intel/${encodeURIComponent(name)}`;
export async function intelStatus(name: string, exclude: string[]): Promise<({ ok: true } & IntelStatus) | Fail> { const r = await req('GET', `${I(name)}/status?exclude=${encodeURIComponent(exclude.join(','))}`); return r.ok ? { ok: true, ...(r.data as unknown as IntelStatus) } : r; }
export async function intelAnalyze(name: string, exclude: string[], force = false): Promise<{ ok: true; model: IntelModel } | Fail> { const r = await req('POST', `${I(name)}/analyze`, { exclude, force }); return r.ok ? { ok: true, model: r.data.model as unknown as IntelModel } : r; }
export async function intelExplain(name: string, body: { scope: 'project' | 'folder' | 'file'; target?: string; level: 'beginner' | 'advanced'; question?: string }): Promise<{ ok: true; answer: string; unknowns: string[]; mentioned: string[] } | Fail> {
  const r = await req('POST', `${I(name)}/explain`, body);
  return r.ok ? { ok: true, answer: String(r.data.answer ?? ''), unknowns: (r.data.unknowns as string[]) ?? [], mentioned: (r.data.mentioned as string[]) ?? [] } : r;
}
