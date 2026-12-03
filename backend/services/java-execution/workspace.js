// Shared helpers for running a program made of one or more files (multi-file projects), and for reading compiler errors.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_FILES = 60;
export const MAX_TOTAL = 400_000; // characters across all files
const SEG = /^[\w.\- +()]{1,80}$/;

// A safe relative path: "src/Util.java", never "../x", "/etc/x", "a\\b" or ".".
export function safeRelPath(p) {
  if (typeof p !== 'string' || !p || p.length > 200 || p.includes('\\') || p.startsWith('/')) return null;
  const parts = p.split('/');
  if (parts.some((s) => !SEG.test(s) || s === '.' || s === '..')) return null;
  return parts.join('/');
}

// Returns { files } or { error }. Each file is { path, content }.
export function cleanFiles(files, entry) {
  if (!Array.isArray(files) || !files.length) return { error: 'The project has no files.' };
  if (files.length > MAX_FILES) return { error: `A project can have up to ${MAX_FILES} files.` };
  const out = []; const seen = new Set(); let total = 0;
  for (const f of files) {
    const p = safeRelPath(f?.path);
    if (!p) return { error: `"${String(f?.path ?? '').slice(0, 80)}" is not a valid file name.` };
    if (seen.has(p.toLowerCase())) return { error: `"${p}" appears twice.` };
    if (typeof f.content !== 'string') return { error: `"${p}" has no text.` };
    total += f.content.length;
    if (total > MAX_TOTAL) return { error: 'The project is too big to run (400 KB of code max).' };
    seen.add(p.toLowerCase()); out.push({ path: p, content: f.content });
  }
  const e = safeRelPath(entry);
  if (!e || !out.some((f) => f.path === e)) return { error: 'Choose which file to run (the main file).' };
  return { files: out, entry: e };
}

export async function writeFiles(dir, files) {
  for (const f of files) {
    const target = path.join(dir, ...f.path.split('/'));
    if (!target.startsWith(dir + path.sep)) throw new Error('bad path');
    await mkdir(path.dirname(target), { recursive: true, mode: 0o777 });
    await writeFile(target, f.content, { mode: 0o644 });
  }
}

// Java: which class to start for an entry file (package + file name).
export function javaMainClass(entryPath, content) {
  const cls = path.posix.basename(entryPath).replace(/\.java$/, '');
  const pkg = (/^\s*package\s+([\w.]+)\s*;/m.exec(String(content).replace(/\/\*[\s\S]*?\*\//g, '')) || [])[1];
  return pkg ? `${pkg}.${cls}` : cls;
}

// Compiler messages from javac, gcc and clang: "path/File.ext:LINE:(COL:) error: message".
export function parseCompilerErrors(text, single) {
  const out = [];
  const re = /^(?:\.\/)?([^\s:][^:\n]*?\.(?:java|c|cc|cpp|cxx|h|hpp)):(\d+):(?:(\d+):)?\s*(?:fatal )?error:\s*(.*)$/gm;
  let m;
  while ((m = re.exec(String(text)))) out.push({ line: Number(m[2]), ...(m[3] ? { column: Number(m[3]) } : {}), message: m[4], file: single ? undefined : m[1] });
  return out.map((e) => (e.file === undefined ? (delete e.file, e) : e));
}

// Python / JavaScript runtime and syntax errors: the deepest frame that is one of the project's own files.
export function parseScriptErrors(lang, text, fileNames) {
  const s = String(text);
  if (lang === 'python') {
    let hit = null; const re = /File "(?:[^"]*[\/\\])?([^"\/\\]+\.py)", line (\d+)/g; let m;
    while ((m = re.exec(s))) if (!fileNames || fileNames.includes(m[1])) hit = { file: m[1], line: Number(m[2]) };
    const last = s.trim().split('\n').pop() ?? '';
    return hit ? [{ line: hit.line, message: last.trim(), ...(fileNames ? { file: hit.file } : {}) }] : [];
  }
  const m = /([\w.\-]+\.js):(\d+)/.exec(s);
  const msg = (/^\s*(SyntaxError.*)$/m.exec(s) || [])[1];
  return m && msg ? [{ line: Number(m[2]), message: msg.trim(), ...(fileNames ? { file: m[1] } : {}) }] : [];
}

// Short, beginner-friendly words for exit codes and signals, shared by every runner.
export const SIGNALS = { SIGSEGV: 'segmentation fault (the program touched memory it should not, e.g. an array index out of range or a null pointer)', SIGFPE: 'arithmetic error (for example dividing an integer by zero)', SIGABRT: 'the program aborted (often a failed assert or a memory error the C library caught)', SIGKILL: 'the program was stopped (probably out of memory)', SIGBUS: 'bus error (bad memory access)', SIGILL: 'illegal instruction', SIGXCPU: 'the CPU time limit was reached', SIGXFSZ: 'the program wrote too much to a file' };
