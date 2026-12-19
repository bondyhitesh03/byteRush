// "Local" runner: compiles and runs Java as ordinary child processes inside the server's own container.
// Use it where Docker-in-Docker isn't available (Render and similar hosts): RUNNER=local.
// Hardening: no secrets in the child's environment, a throw-away working folder, CPU/file/process limits, a wall-clock timeout,
// the child runs as the unprivileged user "nobody" when the server runs as root, and (when the host allows it) no network.
// macOS: a sandbox-exec profile (no network, writes only to temp folders) that is self-tested at first use and skipped if it doesn't work.
// Windows: no extra sandbox, programs run with your own account (like running code in an IDE).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, chmod, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanFiles, javaMainClass, parseCompilerErrors, writeFiles } from './workspace.js';

const RUN_TIMEOUT = () => Number(process.env.RUN_TIMEOUT_MS || 5000);
const COMPILE_TIMEOUT = () => Number(process.env.COMPILE_TIMEOUT_MS || 15000);
const MAX_OUT = 64 * 1024;

const IS_WIN = process.platform === 'win32';
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const DROP = IS_ROOT ? { uid: 65534, gid: 65534 } : {};
const probe = (cmd, args, opts = {}) => { try { return spawnSync(cmd, args, { timeout: 5000, stdio: 'ignore', ...opts }).status === 0; } catch { return false; } };
const HAS_JAVAC = probe('javac', ['-version']);
const HAS_JAVA = probe('java', ['-version']);
const NO_NET = process.platform === 'linux' && probe('unshare', ['-rn', 'true'], DROP);
export const localInfo = () => ({ platform: process.platform, javac: HAS_JAVAC, java: HAS_JAVA, dropsPrivileges: IS_ROOT, networkBlocked: NO_NET });

// Only these variables reach visitors' programs: no secrets, no tokens.
// ELECTRON_RUN_AS_NODE: in the desktop app "node" is the app's own binary, which only behaves as Node.js with this set
// (without it, running JavaScript on the server, e.g. grading JavaScript answers, started a second copy of the app instead).
const ENV_KEEP = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'JAVA_HOME', 'LANG', 'ELECTRON_RUN_AS_NODE'];
const SAFE_ENV = { ...Object.fromEntries(ENV_KEEP.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME: IS_ROOT ? '/tmp' : (process.env.HOME || '/tmp'), ...(process.env.LANG ? {} : { LANG: 'C.UTF-8' }) };
// The process limit (ulimit -u) counts EVERY process of the user, not just the program's. A fixed 512 broke compiling on computers
// that already run hundreds of processes (clang could not start its helpers). So the limit is "what is running now + 256":
// enough for compilers, still a stop for fork bombs. When the server runs as root, programs run as "nobody", which owns almost nothing.
let procs = { at: 0, n: 0 };
function userProcessCount() {
  if (IS_WIN || IS_ROOT) return 0;
  if (Date.now() - procs.at < 20_000) return procs.n;
  try {
    const out = spawnSync('ps', ['-U', String(process.getuid()), '-o', 'pid='], { encoding: 'utf8', timeout: 3000 }).stdout || '';
    procs = { at: Date.now(), n: out.split('\n').filter((l) => l.trim()).length };
  } catch { procs = { at: Date.now(), n: 2000 }; }
  return procs.n;
}
export const processLimit = () => Math.max(512, userProcessCount() + 256);
const script = (limitMemory) => `ulimit -t 20 2>/dev/null; ulimit -f 8192 2>/dev/null; ulimit -u ${processLimit()} 2>/dev/null; ${limitMemory ? 'ulimit -v 2097152 2>/dev/null; ' : ''}exec "$@"`;
// C, C++ and Python get a memory ceiling too (limitMemory). The JVM can't: it reserves a lot of address space.
const wrap = (cmd, args, profile, limitMemory) => {
  if (IS_WIN) return [cmd, ...args]; // no bash on Windows
  const base = ['bash', '-c', script(limitMemory), 'bash', cmd, ...args];
  if (profile) return ['sandbox-exec', '-p', profile, ...base];
  return NO_NET ? ['unshare', '-rn', ...base] : base;
};
const JVM = ['-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-XX:-UsePerfData', '-Dfile.encoding=UTF-8'];

// macOS sandbox profile, verified once with a real Java run (and silently skipped if it doesn't work on this Mac).
let sandboxPromise;
function sandboxProfile() {
  if (!sandboxPromise) sandboxPromise = (async () => {
    if (process.platform !== 'darwin' || process.env.BYTERUSH_NO_SANDBOX) return null;
    let dir;
    try {
      const tmp = await realpath(tmpdir());
      const profile = `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${tmp}") (subpath "/private/tmp") (literal "/dev/null") (literal "/dev/dtracehelper") (literal "/dev/tty"))`;
      dir = await mkdtemp(path.join(tmpdir(), 'byterush-sb-'));
      await chmod(dir, 0o777);
      await writeFile(path.join(dir, 'SbTest.java'), 'public class SbTest { public static void main(String[] a) { System.out.println("sandbox-ok"); } }');
      const r = HAS_JAVA
        ? await execWith(profile, 'java', launcherFlags('SbTest.java'), { cwd: dir, timeoutMs: 30000, stdin: '' })
        : await execWith(profile, '/bin/echo', ['sandbox-ok'], { cwd: dir, timeoutMs: 10000, stdin: '' });
      return r.code === 0 && r.stdout.trim() === 'sandbox-ok' ? profile : null;
    } catch { return null; } finally { if (dir) rm(dir, { recursive: true, force: true }).catch(() => {}); }
  })();
  return sandboxPromise;
}

const exec = async (cmd, args, opts) => execWith(await sandboxProfile(), cmd, args, opts);
export const localExec = exec; // used by the C, C++ and Python runner (polyglot.js)

function execWith(profile, cmd, args, { cwd, timeoutMs, stdin, limitMemory, signal, maxOut = MAX_OUT }) {
  return new Promise((resolve) => {
    const [bin, ...rest] = wrap(cmd, args, profile, limitMemory);
    const started = Date.now();
    let p;
    try { p = spawn(bin, rest, { cwd, env: SAFE_ENV, detached: !IS_WIN, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...DROP }); }
    catch (e) { return resolve({ spawnError: e.message }); }
    let stdout = '', stderr = '', timedOut = false, truncated = false;
    const add = (cur, d) => { if (cur.length >= maxOut) { truncated = true; return cur; } return cur + d.toString("utf8"); }; // maxOut: bigger for the code analyzers (JSON), 64 KB for programs
    p.stdout.on('data', (d) => (stdout = add(stdout, d)));
    p.stderr.on('data', (d) => (stderr = add(stderr, d)));
    p.stdin.on('error', () => {});
    p.stdin.end(stdin ?? '');
    const kill = () => {
      if (IS_WIN) { try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch { /* ignore */ } try { p.kill('SIGKILL'); } catch { /* gone */ } return; }
      try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    // Stop button / closed request: kill the whole process group straight away.
    let cancelled = false;
    const onAbort = () => { cancelled = true; kill(); };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    p.on('error', (e) => { done(); resolve({ spawnError: e.message, stdout, stderr }); });
    p.on('close', (code, sig) => { done(); resolve({ code, signal: sig, stdout, stderr, timedOut: timedOut && !cancelled, cancelled, truncated, ms: Date.now() - started }); });
  });
}

const names = (source) => {
  const cls = (/public\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)/.exec(source) || [])[1] || 'Main';
  return { cls, file: `${cls}.java` };
};
const parseErrors = (text, multi) => parseCompilerErrors(text, !multi);
const compileFlags = (...files) => ['-J-Xmx192m', '-J-XX:+UseSerialGC', '-J-XX:TieredStopAtLevel=1', '-encoding', 'UTF-8', '-d', '.', ...files];
const runFlags = (cls) => ['-Xmx128m', '-Xss1m', ...JVM, '-XX:+ExitOnOutOfMemoryError', '-cp', '.', cls];
const launcherFlags = (file) => ['-Xmx192m', '-Xss1m', ...JVM, '-XX:+ExitOnOutOfMemoryError', file]; // no javac installed: compile+run in one go
const unavailable = (why) => ({ status: 'unavailable', message: process.env.BYTERUSH_DESKTOP
  ? "Java isn't installed on this computer yet. Install the free JDK from https://adoptium.net (choose the latest LTS), then restart ByteRush."
  : `Java could not be started on this server (${why}).` });
const compileFailed = (r, file) => r.code !== 0 && (/error: compilation failed/.test(r.stderr) || (new RegExp(`${file.replace('.', '\\.')}:\\d+: error:`).test(r.stderr) && !r.stdout));
const compileErr = (r, multi) => ({ status: 'compile_error', stderr: r.stderr.replace(/error: compilation failed\s*$/m, '').trim() || r.stderr, errors: parseErrors(r.stderr, multi), timeMs: r.ms });

export const cancelledResult = (r) => ({ status: 'cancelled', stdout: r?.stdout ?? '', stderr: 'Stopped. You pressed Stop before the program finished.', timeMs: r?.ms });
export const timeoutText = (ms) => `Stopped after ${Math.round(ms / 100) / 10}s (the time limit). The program may be stuck in an infinite loop, waiting for input it never gets, or doing too much work. You can raise the limit in Settings → Running code.`;
function classify(r, runMs = RUN_TIMEOUT()) {
  if (r.spawnError) return unavailable(r.spawnError);
  if (r.cancelled) return cancelledResult(r);
  if (r.timedOut) return { status: 'timeout', phase: 'run', stdout: r.stdout, stderr: timeoutText(runMs), timeMs: r.ms, truncated: r.truncated };
  if (r.code !== 0) return { status: 'runtime_error', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated };
  return { status: 'ok', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated };
}

async function workdir(source, file) {
  const dir = await mkdtemp(path.join(tmpdir(), 'byterush-'));
  await chmod(dir, 0o777); // the unprivileged runner user must be able to write class files here
  await writeFile(path.join(dir, file), source, { mode: 0o644 });
  return dir;
}

// A Java program: one source string (the Playground) or several files (a project). Returns what to compile and run.
async function prepare(source, opts) {
  if (opts?.files) {
    const c = cleanFiles(opts.files, opts.entry);
    if (c.error) return { error: c.error };
    const javaFiles = c.files.filter((f) => f.path.endsWith('.java')).map((f) => f.path);
    if (!c.entry.endsWith('.java')) return { error: 'The main file of a Java project must be a .java file.' };
    const dir = await mkdtemp(path.join(tmpdir(), 'byterush-'));
    await chmod(dir, 0o777);
    await writeFiles(dir, c.files);
    const entry = c.files.find((f) => f.path === c.entry);
    return { dir, multi: true, javaFiles, cls: javaMainClass(c.entry, entry.content), file: c.entry };
  }
  const { cls, file } = names(source);
  return { dir: await workdir(source, file), multi: false, javaFiles: [file], cls, file };
}
const runLimit = (opts) => (opts?.timeoutMs > 0 ? opts.timeoutMs : RUN_TIMEOUT());
const bad = (message) => ({ status: 'error', message });

export async function localRunJava(source, stdin = '', opts = {}) {
  const w = await prepare(source, opts);
  if (w.error) return bad(w.error);
  const { dir, multi, javaFiles, cls, file } = w;
  const signal = opts.signal; const runMs = runLimit(opts);
  try {
    if (!HAS_JAVAC) {
      if (multi && javaFiles.length > 1) return unavailable('javac is needed to run a project with several Java files');
      const r = await exec('java', launcherFlags(file), { cwd: dir, timeoutMs: COMPILE_TIMEOUT() + runMs, stdin, signal });
      return compileFailed(r, path.basename(file)) ? compileErr(r, multi) : classify(r, runMs);
    }
    const c = await exec('javac', compileFlags(...javaFiles), { cwd: dir, timeoutMs: COMPILE_TIMEOUT(), signal });
    if (c.spawnError) return unavailable(c.spawnError);
    if (c.cancelled) return cancelledResult(c);
    if (c.timedOut) return { status: 'timeout', phase: 'compile', stdout: '', stderr: 'Compilation timed out.', timeMs: c.ms };
    if (c.code !== 0) return compileErr(c, multi);
    return classify(await exec('java', runFlags(cls), { cwd: dir, timeoutMs: runMs, stdin, signal }), runMs);
  } finally { rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

export async function localRunJavaCases(source, inputs, opts = {}) {
  const w = await prepare(source, opts);
  if (w.error) return { status: 'compile_error', stderr: w.error, errors: [] };
  const { dir, multi, javaFiles, cls, file } = w;
  const signal = opts.signal; const runMs = runLimit(opts);
  try {
    if (HAS_JAVAC) {
      const c = await exec('javac', compileFlags(...javaFiles), { cwd: dir, timeoutMs: COMPILE_TIMEOUT(), signal });
      if (c.spawnError) return { status: 'unavailable' };
      if (c.cancelled) return { status: 'cancelled' };
      if (c.timedOut) return { status: 'compile_error', stderr: 'Compilation timed out.', errors: [] };
      if (c.code !== 0) { const e = compileErr(c, multi); return { status: 'compile_error', stderr: e.stderr, errors: e.errors }; }
    }
    const results = [];
    for (const input of inputs) {
      const r = HAS_JAVAC
        ? await exec('java', runFlags(cls), { cwd: dir, timeoutMs: runMs, stdin: input, signal })
        : await exec('java', launcherFlags(file), { cwd: dir, timeoutMs: COMPILE_TIMEOUT() + runMs, stdin: input, signal });
      if (r.spawnError) return { status: 'unavailable' };
      if (r.cancelled) return { status: 'cancelled' };
      if (!HAS_JAVAC && compileFailed(r, path.basename(file))) { const e = compileErr(r, multi); return { status: 'compile_error', stderr: e.stderr, errors: e.errors }; }
      results.push({ status: r.timedOut ? 'timeout' : r.code === 0 ? 'ok' : 'runtime_error', stdout: r.stdout ?? '', stderr: r.stderr ?? '', timeMs: r.ms });
    }
    return { status: 'ok', results };
  } finally { rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

// For the debugger: Java tools and the sandboxed exec, so a debug session runs with the same limits as a normal run.
export const javaTools = () => ({ javac: HAS_JAVAC, java: HAS_JAVA });
export { exec as sandboxedExec, wrap as sandboxWrap, sandboxProfile, SAFE_ENV, DROP, IS_WIN, HAS_JAVAC };
