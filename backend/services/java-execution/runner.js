// Runs untrusted Java inside throw-away Docker containers.
// No network, 256MB RAM, 1 CPU, 64 pids, all caps dropped, non-root,
// read-only root FS, source mounted read-only at run time.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { localRunJava, localRunJavaCases, cancelledResult, timeoutText } from './local.js';
import { cleanFiles, javaMainClass, parseCompilerErrors, writeFiles } from './workspace.js';
import { isOtherLanguage, runOther, runOtherCases } from './polyglot.js';

const IMAGE = process.env.JAVA_IMAGE || 'eclipse-temurin:21-jdk';
const RUN_TIMEOUT = Number(process.env.RUN_TIMEOUT_MS || 5000);
const COMPILE_TIMEOUT = Number(process.env.COMPILE_TIMEOUT_MS || 15000);
const MAX_OUT = 64 * 1024;

const LIMITS = ['--network', 'none', '--memory', '256m', '--memory-swap', '256m',
  '--cpus', '1', '--pids-limit', '64', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges', '--user', '65534:65534'];

function dockerRun(mount, cmd, timeoutMs, stdin, signal) {
  const name = `algocoach-${randomUUID()}`;
  const args = ['run', '--rm', '--name', name, ...(stdin !== undefined ? ['-i'] : []), ...LIMITS, '--read-only',
    '--tmpfs', '/tmp:rw,size=32m', '-v', mount, '-w', '/work', IMAGE, ...cmd];
  return new Promise((resolve) => {
    const started = Date.now();
    const p = spawn('docker', args);
    if (stdin !== undefined) { p.stdin.on('error', () => {}); p.stdin.end(stdin); } // program input, then EOF
    let stdout = '', stderr = '', timedOut = false, truncated = false;
    const add = (cur, d) => {
      if (cur.length >= MAX_OUT) { truncated = true; return cur; }
      return cur + d.toString('utf8');
    };
    p.stdout.on('data', (d) => (stdout = add(stdout, d)));
    p.stderr.on('data', (d) => (stderr = add(stderr, d)));
    const stop = () => spawn('docker', ['kill', name]).on('error', () => {});
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    let cancelled = false;
    const onAbort = () => { cancelled = true; stop(); };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    p.on('error', (e) => { done(); resolve({ spawnError: e.message, stdout, stderr }); });
    p.on('close', (code) => { done(); resolve({ code, stdout, stderr, timedOut: timedOut && !cancelled, cancelled, truncated, ms: Date.now() - started }); });
  });
}

// One source string (Playground) or a project's files. Returns { dir, javaFiles, cls, multi } or { error }.
async function prepareJava(source, opts) {
  const dir = await mkdtemp(path.join(tmpdir(), 'algocoach-'));
  await chmod(dir, 0o777); // container runs as nobody and must write .class files
  if (opts?.files) {
    const c = cleanFiles(opts.files, opts.entry);
    if (c.error || !c.entry.endsWith('.java')) { rm(dir, { recursive: true, force: true }).catch(() => {}); return { error: c.error || 'The main file of a Java project must be a .java file.' }; }
    await writeFiles(dir, c.files);
    return { dir, multi: true, javaFiles: c.files.filter((f) => f.path.endsWith('.java')).map((f) => f.path), cls: javaMainClass(c.entry, c.files.find((f) => f.path === c.entry).content) };
  }
  const cls = (/public\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)/.exec(source) || [])[1] || 'Main';
  await writeFile(path.join(dir, `${cls}.java`), source, { mode: 0o644 });
  return { dir, multi: false, javaFiles: [`${cls}.java`], cls };
}
const JAVAC = (files) => ['javac', '-J-Xmx192m', '-encoding', 'UTF-8', '-d', '.', ...files];
const JAVA = (cls) => ['java', '-Xmx128m', '-XX:-UsePerfData', '-cp', '/work', cls];
const runLimit = (opts) => (opts?.timeoutMs > 0 ? opts.timeoutMs : RUN_TIMEOUT);
const dockerDown = (c) => /Unable to find image|Cannot connect to the Docker/i.test(c.stderr) && !/error:/.test(c.stderr);

async function dockerRunJava(source, stdin = '', opts = {}) {
  const w = await prepareJava(source, opts);
  if (w.error) return { status: 'error', message: w.error };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    const c = await dockerRun(`${w.dir}:/work`, JAVAC(w.javaFiles), COMPILE_TIMEOUT, undefined, signal);
    if (c.spawnError) return { status: 'unavailable', message: `Docker not available: ${c.spawnError}` };
    if (c.cancelled) return cancelledResult(c);
    if (c.timedOut) return { status: 'timeout', phase: 'compile', stdout: '', stderr: 'Compilation timed out.', timeMs: c.ms };
    if (c.code !== 0) {
      if (dockerDown(c)) return { status: 'unavailable', message: c.stderr.trim().slice(0, 500) };
      return { status: 'compile_error', stderr: c.stderr, errors: parseCompilerErrors(c.stderr, !w.multi), timeMs: c.ms };
    }
    const r = await dockerRun(`${w.dir}:/work:ro`, JAVA(w.cls), runMs, stdin, signal);
    if (r.cancelled) return cancelledResult(r);
    if (r.timedOut) return { status: 'timeout', phase: 'run', stdout: r.stdout, stderr: timeoutText(runMs), timeMs: r.ms, truncated: r.truncated };
    if (r.code === 137) return { status: 'runtime_error', stdout: r.stdout, stderr: 'Process was killed (likely out of memory).', timeMs: r.ms };
    if (r.code !== 0) return { status: 'runtime_error', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated, exitCode: r.code };
    return { status: 'ok', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated };
  } finally {
    rm(w.dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Compiles once, then runs the program once per input (used for grading and test verification).
async function dockerRunJavaCases(source, inputs, opts = {}) {
  const w = await prepareJava(source, opts);
  if (w.error) return { status: 'compile_error', stderr: w.error, errors: [] };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    const c = await dockerRun(`${w.dir}:/work`, JAVAC(w.javaFiles), COMPILE_TIMEOUT, undefined, signal);
    if (c.cancelled) return { status: 'cancelled' };
    if (c.spawnError || (c.code !== 0 && dockerDown(c))) return { status: 'unavailable' };
    if (c.timedOut) return { status: 'compile_error', stderr: 'Compilation timed out.', errors: [] };
    if (c.code !== 0) return { status: 'compile_error', stderr: c.stderr, errors: parseCompilerErrors(c.stderr, !w.multi) };
    const results = [];
    for (const input of inputs) {
      const r = await dockerRun(`${w.dir}:/work:ro`, JAVA(w.cls), runMs, input, signal);
      if (r.cancelled) return { status: 'cancelled' };
      results.push({ status: r.timedOut ? 'timeout' : r.code === 0 ? 'ok' : 'runtime_error', stdout: r.stdout ?? '', stderr: r.stderr ?? '', timeMs: r.ms });
    }
    return { status: 'ok', results };
  } finally {
    rm(w.dir, { recursive: true, force: true }).catch(() => {});
  }
}

// RUNNER=docker (default): one throw-away Docker container per run. RUNNER=local: child processes inside this container (see local.js).
const useLocal = () => (process.env.RUNNER || 'docker') === 'local';
export const runJava = (source, stdin = '', opts = {}) => (useLocal() ? localRunJava(source, stdin, opts) : dockerRunJava(source, stdin, opts));
export const runJavaCases = (source, inputs, opts = {}) => (useLocal() ? localRunJavaCases(source, inputs, opts) : dockerRunJavaCases(source, inputs, opts));
export const runnerMode = () => (useLocal() ? 'local' : 'docker');

// One entry point for every language the server can run: Java (above) plus C, C++ and Python (polyglot.js).
export const supportsLanguage = (language) => language === 'java' || isOtherLanguage(language);
// opts: { signal (AbortSignal: Stop), timeoutMs (run limit), files + entry (a multi-file project instead of one source) }
export const runProgram = (language, source, stdin = '', opts = {}) => (language === 'java' ? runJava(source, stdin, opts) : runOther(language, source, stdin, opts));
export const runCases = (language, source, inputs, opts = {}) => (language === 'java' ? runJavaCases(source, inputs, opts) : runOtherCases(language, source, inputs, opts));
