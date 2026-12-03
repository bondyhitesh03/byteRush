// Runs C, C++ and Python programs. Same two modes as Java: RUNNER=docker (throw-away container per run) or RUNNER=local
// (child processes with the same hardening as local.js).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { localExec, cancelledResult, timeoutText } from './local.js';
import { cleanFiles, writeFiles, parseCompilerErrors, parseScriptErrors, SIGNALS as SIGNAL_TEXT } from './workspace.js';

const RUN_TIMEOUT = () => Number(process.env.RUN_TIMEOUT_MS || 5000);
const COMPILE_TIMEOUT = () => Number(process.env.COMPILE_TIMEOUT_MS || 15000);
const MAX_OUT = 64 * 1024;
const IS_WIN = process.platform === 'win32';
const PY = IS_WIN ? 'python' : 'python3';

// JavaScript programs read input through input()/inputAll(), same as in the browser playground. The prelude sits on the SAME line as the
// first line of the learner's code, so error line numbers still match the editor.
const JS_PRELUDE = "const __in=(()=>{const fs=require('fs');const chunks=[];const buf=Buffer.alloc(65536);for(;;){let n;try{n=fs.readSync(0,buf,0,buf.length,null);}catch(e){if(e.code==='EAGAIN'){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);continue;}if(e.code==='EOF')break;throw e;}if(!n)break;chunks.push(Buffer.from(buf.subarray(0,n)));}return Buffer.concat(chunks).toString('utf8');})();const __ls=__in.split(/\\r?\\n/);if(__ls.length&&__ls[__ls.length-1]==='')__ls.pop();let __n=0;const input=()=>(__n<__ls.length?__ls[__n++]:null);const inputAll=()=>__in;(async()=>{";
const wrapJs = (src) => `${JS_PRELUDE}${src}\n})().catch((e)=>{console.error(e&&e.stack?e.stack:String(e));process.exitCode=1;});\n`;
const BIN = IS_WIN ? ['main.exe'] : ['./main'];

export const LANGUAGES = {
  c: { name: 'C', file: 'main.c', tool: 'gcc', compile: ['gcc', '-O1', '-std=gnu17', '-o', 'main', 'main.c', '-lm'], localRun: BIN, dockerRun: ['./main'], image: process.env.C_IMAGE || 'gcc:13', limitMemory: true },
  cpp: { name: 'C++', file: 'main.cpp', tool: 'g++', compile: ['g++', '-O1', '-std=gnu++17', '-o', 'main', 'main.cpp'], localRun: BIN, dockerRun: ['./main'], image: process.env.C_IMAGE || 'gcc:13', limitMemory: true },
  python: { name: 'Python', file: 'main.py', tool: PY, compile: null, localRun: [PY, '-u', 'main.py'], dockerRun: ['python3', '-u', 'main.py'], image: process.env.PY_IMAGE || 'python:3.12-slim', limitMemory: true },
  js: { name: 'JavaScript', file: 'main.js', tool: null, compile: null, localRun: [process.execPath, '--max-old-space-size=128', 'main.js'], dockerRun: ['node', '--max-old-space-size=128', 'main.js'], image: process.env.NODE_IMAGE || 'node:20-alpine', limitMemory: false, wrap: wrapJs },
};

// ---------- is the tool installed? ----------
const HOW = {
  c: { darwin: 'Install Apple\'s free Command Line Tools: open Terminal and run  xcode-select --install', win32: 'Install a C compiler, for example: winget install BrechtSanders.WinLibs.POSIX.UCRT', linux: 'Install one with: sudo apt install build-essential' },
  python: { darwin: 'Install Python from https://www.python.org/downloads (or Apple\'s Command Line Tools: xcode-select --install)', win32: 'Install Python from https://www.python.org/downloads (or: winget install Python.Python.3.12)', linux: 'Install it with: sudo apt install python3' },
};
const have = {};
function hasTool(lang) {
  if (have[lang] !== undefined) return have[lang];
  const tool = LANGUAGES[lang].tool;
  if (!tool) return (have[lang] = true); // JavaScript runs on the same Node that runs ByteRush
  let ok = false;
  try {
    // On a Mac without developer tools, /usr/bin/gcc, g++ and python3 are stubs that pop up an installer: check first.
    if (process.platform === 'darwin' && spawnSync('xcode-select', ['-p'], { stdio: 'ignore' }).status !== 0) {
      const found = spawnSync('which', [tool], { encoding: 'utf8' }).stdout.trim();
      ok = Boolean(found) && !found.startsWith('/usr/bin/');
    } else ok = spawnSync(tool, ['--version'], { stdio: 'ignore', timeout: 8000, shell: IS_WIN }).status === 0;
  } catch { ok = false; }
  return (have[lang] = ok);
}
const unavailable = (lang) => ({
  status: 'unavailable',
  message: process.env.BYTERUSH_DESKTOP
    ? `${LANGUAGES[lang].name} isn't installed on this computer yet. ${HOW[lang === 'python' ? 'python' : 'c'][process.platform] ?? HOW[lang === 'python' ? 'python' : 'c'].linux}. Then restart ByteRush.`
    : `${LANGUAGES[lang].name} could not be started on this server.`,
});

// ---------- turning raw output into a result ----------
const SIGNALS = SIGNAL_TEXT;
const DOCKER_CODES = { 139: 'SIGSEGV', 136: 'SIGFPE', 134: 'SIGABRT', 137: 'SIGKILL', 135: 'SIGBUS', 132: 'SIGILL' };

function parseErrors(lang, text, fileNames) {
  if (lang === 'python' || lang === 'js') return parseScriptErrors(lang, text, fileNames);
  return parseCompilerErrors(text, !fileNames);
}
const compileResult = (lang, r, names) => ({ status: 'compile_error', stderr: r.stderr, errors: parseErrors(lang, r.stderr, names), timeMs: r.ms });

function classify(lang, r, runMs = RUN_TIMEOUT(), names) {
  if (r.spawnError) return unavailable(lang);
  if (r.cancelled) return cancelledResult(r);
  if (r.timedOut) return { status: 'timeout', phase: 'run', stdout: r.stdout, stderr: timeoutText(runMs), timeMs: r.ms, truncated: r.truncated };
  const signal = r.signal || DOCKER_CODES[r.code];
  if (signal) return { status: 'runtime_error', stdout: r.stdout, stderr: `${r.stderr}${r.stderr && !r.stderr.endsWith('\n') ? '\n' : ''}Program crashed: ${SIGNALS[signal] ?? signal}.`, timeMs: r.ms, truncated: r.truncated };
  if (r.code !== 0) {
    // Python reports syntax mistakes when it starts the program: show those like compile errors.
    if ((lang === 'python' || lang === 'js') && /^\s*(SyntaxError|IndentationError|TabError)/m.test(r.stderr)) return compileResult(lang, r, names);
    return { status: 'runtime_error', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated, exitCode: r.code, errors: parseErrors(lang, r.stderr, names) };
  }
  return { status: 'ok', stdout: r.stdout, stderr: r.stderr, timeMs: r.ms, truncated: r.truncated };
}

// ---------- one file or a project ----------
const SOURCES = { c: /\.c$/, cpp: /\.(cpp|cc|cxx|c)$/ };
// Writes the program into a fresh folder. Returns { dir, compile, run, names } or { error }.
async function prepare(lang, source, opts, docker) {
  const L = LANGUAGES[lang];
  const dir = await mkdtemp(path.join(tmpdir(), 'byterush-'));
  await chmod(dir, 0o777); // the unprivileged runner user must be able to write the compiled program here
  const runCmd = docker ? L.dockerRun : L.localRun;
  if (!opts?.files) {
    await writeFile(path.join(dir, L.file), L.wrap ? L.wrap(source) : source, { mode: 0o644 });
    return { dir, compile: L.compile, run: runCmd, names: undefined };
  }
  const c = cleanFiles(opts.files, opts.entry);
  if (c.error) { rm(dir, { recursive: true, force: true }).catch(() => {}); return { error: c.error }; }
  const files = c.files.map((f) => (f.path === c.entry && L.wrap ? { ...f, content: L.wrap(f.content) } : f));
  await writeFiles(dir, files);
  const names = c.files.map((f) => f.path.split('/').pop());
  if (L.compile) {
    const srcs = c.files.map((f) => f.path).filter((p) => SOURCES[lang].test(p));
    if (!srcs.length) { rm(dir, { recursive: true, force: true }).catch(() => {}); return { error: `The project has no ${L.name} source files.` }; }
    const incs = [...new Set(c.files.map((f) => f.path.split('/').slice(0, -1).join('/')).filter(Boolean))].flatMap((d) => ['-I', d]);
    const compile = lang === 'c' ? ['gcc', '-O1', '-std=gnu17', '-I', '.', ...incs, '-o', 'main', ...srcs, '-lm'] : ['g++', '-O1', '-std=gnu++17', '-I', '.', ...incs, '-o', 'main', ...srcs];
    return { dir, compile, run: runCmd, names: undefined /* compiler errors carry their own paths */, multi: true };
  }
  const entryArgs = runCmd.map((a) => (a === L.file ? c.entry : a));
  return { dir, compile: null, run: entryArgs, names };
}
const runLimit = (opts) => (opts?.timeoutMs > 0 ? opts.timeoutMs : RUN_TIMEOUT());
// Error messages mention the throw-away folder (/private/var/folders/.../byterush-x1y2/main.py): show just "main.py".
// On macOS the temp folder has two names (/var/... and /private/var/...): strip both, the longer one first.
const tidy = (r, dir) => { if (r && typeof r.stderr === 'string') { for (const d of [`/private${dir}`, dir]) r.stderr = r.stderr.split(d + path.sep).join(''); r.stderr = r.stderr.split('/work/').join(''); } return r; };
const compileErrors = (lang, r, w) => (w.multi ? { status: 'compile_error', stderr: r.stderr, errors: parseCompilerErrors(r.stderr, false), timeMs: r.ms } : compileResult(lang, r, w.names));

// ---------- local mode ----------
async function runLocal(lang, source, stdin, opts = {}) {
  const L = LANGUAGES[lang];
  if (!hasTool(lang)) return unavailable(lang);
  const w = await prepare(lang, source, opts, false);
  if (w.error) return { status: 'error', message: w.error };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    if (w.compile) {
      const c = await localExec(w.compile[0], w.compile.slice(1), { cwd: w.dir, timeoutMs: COMPILE_TIMEOUT(), limitMemory: true, signal });
      if (c.spawnError) return unavailable(lang);
      if (c.cancelled) return cancelledResult(c);
      if (c.timedOut) return { status: 'timeout', phase: 'compile', stdout: '', stderr: 'Compilation timed out.', timeMs: c.ms };
      if (c.code !== 0) return compileErrors(lang, tidy(c, w.dir), w);
    }
    return classify(lang, tidy(await localExec(w.run[0], w.run.slice(1), { cwd: w.dir, timeoutMs: runMs, stdin, limitMemory: L.limitMemory, signal }), w.dir), runMs, w.names);
  } finally { rm(w.dir, { recursive: true, force: true }).catch(() => {}); }
}

// ---------- docker mode ----------
const LIMITS = ['--network', 'none', '--memory', '256m', '--memory-swap', '256m', '--cpus', '1', '--pids-limit', '64', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534'];
function dockerExec(image, mount, cmd, timeoutMs, stdin, signal) {
  const name = `byterush-${randomUUID()}`;
  const args = ['run', '--rm', '--name', name, ...(stdin !== undefined ? ['-i'] : []), ...LIMITS, '--read-only', '--tmpfs', '/tmp:rw,size=32m', '-v', mount, '-w', '/work', image, ...cmd];
  return new Promise((resolve) => {
    const started = Date.now();
    const p = spawn('docker', args);
    if (stdin !== undefined) { p.stdin.on('error', () => {}); p.stdin.end(stdin); }
    let stdout = '', stderr = '', timedOut = false, truncated = false;
    const add = (cur, d) => { if (cur.length >= MAX_OUT) { truncated = true; return cur; } return cur + d.toString('utf8'); };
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
async function runDocker(lang, source, stdin, opts = {}) {
  const L = LANGUAGES[lang];
  const w = await prepare(lang, source, opts, true);
  if (w.error) return { status: 'error', message: w.error };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    // Docker itself failing (not installed, daemon off, image can't be downloaded) is different from the program failing.
    const down = (r) => r.spawnError || (/(docker: |Cannot connect to the Docker daemon|Unable to find image)/i.test(r.stderr) && !/\.(c|cpp|h|hpp):\d+/.test(r.stderr));
    if (w.compile) {
      const c = await dockerExec(L.image, `${w.dir}:/work`, w.compile, COMPILE_TIMEOUT(), undefined, signal);
      if (c.cancelled) return cancelledResult(c);
      if (down(c)) return { status: 'unavailable', message: `Docker is not available: ${(c.spawnError || c.stderr).slice(0, 300)}` };
      if (c.timedOut) return { status: 'timeout', phase: 'compile', stdout: '', stderr: 'Compilation timed out.', timeMs: c.ms };
      if (c.code !== 0) return compileErrors(lang, c, w);
    }
    const r = await dockerExec(L.image, `${w.dir}:/work:ro`, w.run, runMs, stdin, signal);
    if (r.cancelled) return cancelledResult(r);
    if (down(r)) return { status: 'unavailable', message: `Docker is not available: ${(r.spawnError || r.stderr).slice(0, 300)}` };
    return classify(lang, r, runMs, w.names);
  } finally { rm(w.dir, { recursive: true, force: true }).catch(() => {}); }
}

export const isOtherLanguage = (lang) => Object.prototype.hasOwnProperty.call(LANGUAGES, lang);
export function runOther(lang, source, stdin = '', opts = {}) {
  return (process.env.RUNNER || 'docker') === 'local' ? runLocal(lang, source, stdin, opts) : runDocker(lang, source, stdin, opts);
}
export const toolAvailable = (lang) => hasTool(lang);

// ---------- many inputs, one program (grading and test verification) ----------
const asCase = (r) => {
  const sig = r.signal || DOCKER_CODES[r.code];
  const status = r.timedOut ? 'timeout' : r.code === 0 && !r.signal ? 'ok' : 'runtime_error';
  return { status, stdout: r.stdout ?? '', stderr: (r.stderr ?? '') + (status === 'runtime_error' && sig ? `${r.stderr && !r.stderr.endsWith('\n') ? '\n' : ''}Program crashed: ${SIGNALS[sig] ?? sig}.` : ''), timeMs: r.ms };
};
const compileFail = (lang, r) => ({ status: 'compile_error', stderr: r.stderr, errors: parseErrors(lang, r.stderr) });

const syntaxFirst = (lang, results, r) => !results.length && r.code !== 0 && (lang === 'python' || lang === 'js') && /^\s*(SyntaxError|IndentationError|TabError)/m.test(r.stderr);

async function casesLocal(lang, source, inputs, opts = {}) {
  const L = LANGUAGES[lang];
  if (!hasTool(lang)) return { status: 'unavailable' };
  const w = await prepare(lang, source, opts, false);
  if (w.error) return { status: 'compile_error', stderr: w.error, errors: [] };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    if (w.compile) {
      const c = await localExec(w.compile[0], w.compile.slice(1), { cwd: w.dir, timeoutMs: COMPILE_TIMEOUT(), limitMemory: true, signal });
      if (c.spawnError) return { status: 'unavailable' };
      if (c.cancelled) return { status: 'cancelled' };
      if (c.timedOut) return { status: 'compile_error', stderr: 'Compilation timed out.', errors: [] };
      if (c.code !== 0) { const e = compileErrors(lang, c, w); return { status: 'compile_error', stderr: e.stderr, errors: e.errors }; }
    }
    const results = [];
    for (const input of inputs) {
      const r = tidy(await localExec(w.run[0], w.run.slice(1), { cwd: w.dir, timeoutMs: runMs, stdin: input, limitMemory: L.limitMemory, signal }), w.dir);
      if (r.spawnError) return { status: 'unavailable' };
      if (r.cancelled) return { status: 'cancelled' };
      if (syntaxFirst(lang, results, r)) return compileFail(lang, r);
      results.push(asCase(r));
    }
    return { status: 'ok', results };
  } finally { rm(w.dir, { recursive: true, force: true }).catch(() => {}); }
}

async function casesDocker(lang, source, inputs, opts = {}) {
  const L = LANGUAGES[lang];
  const w = await prepare(lang, source, opts, true);
  if (w.error) return { status: 'compile_error', stderr: w.error, errors: [] };
  const { signal } = opts; const runMs = runLimit(opts);
  try {
    const down = (r) => r.spawnError || (/(docker: |Cannot connect to the Docker daemon|Unable to find image)/i.test(r.stderr) && !/\.(c|cpp|h|hpp):\d+/.test(r.stderr));
    if (w.compile) {
      const c = await dockerExec(L.image, `${w.dir}:/work`, w.compile, COMPILE_TIMEOUT(), undefined, signal);
      if (c.cancelled) return { status: 'cancelled' };
      if (down(c)) return { status: 'unavailable' };
      if (c.timedOut) return { status: 'compile_error', stderr: 'Compilation timed out.', errors: [] };
      if (c.code !== 0) { const e = compileErrors(lang, c, w); return { status: 'compile_error', stderr: e.stderr, errors: e.errors }; }
    }
    const results = [];
    for (const input of inputs) {
      const r = await dockerExec(L.image, `${w.dir}:/work:ro`, w.run, runMs, input, signal);
      if (r.cancelled) return { status: 'cancelled' };
      if (down(r)) return { status: 'unavailable' };
      if (syntaxFirst(lang, results, r)) return compileFail(lang, r);
      results.push(asCase(r));
    }
    return { status: 'ok', results };
  } finally { rm(w.dir, { recursive: true, force: true }).catch(() => {}); }
}

export function runOtherCases(lang, source, inputs, opts = {}) {
  return (process.env.RUNNER || 'docker') === 'local' ? casesLocal(lang, source, inputs, opts) : casesDocker(lang, source, inputs, opts);
}
