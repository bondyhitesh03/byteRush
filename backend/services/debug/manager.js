// The ByteRush debugger: real step-by-step debugging with each language's own debugger machinery (never an AI guess).
//   Python      -> pydbg.py   (bdb, Python's debugger framework)
//   JavaScript  -> jsdbg.cjs  (Node's inspector, the V8 debugger)
//   Java        -> JdiDriver  (JDI, the JDK's debugger interface)
//   C / C++     -> lldb-dap (macOS, Linux with LLVM) or gdb -i=dap (gdb 14+), spoken to over the Debug Adapter Protocol
// A session holds one running program. The browser long-polls its state and sends commands (continue, step, pause, ...).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, chmod, realpath, mkdir, stat, open as fsOpen } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cleanFiles, writeFiles, javaMainClass, parseCompilerErrors } from '../java-execution/workspace.js';
import { sandboxedExec, sandboxProfile, SAFE_ENV, DROP, IS_WIN, processLimit, javaTools } from '../java-execution/local.js';
import { toolAvailable } from '../java-execution/polyglot.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY = IS_WIN ? 'python' : 'python3';
const MAX_OUTPUT = 256 * 1024;
const IDLE_MS = 10 * 60 * 1000; // a session nobody looks at for 10 minutes is stopped
const MAX_MS = 30 * 60 * 1000;
const MAX_PER_OWNER = 2;
const COMPILE_TIMEOUT = () => Number(process.env.COMPILE_TIMEOUT_MS || 15000);
export const DEBUG_LANGS = ['python', 'js', 'java', 'c', 'cpp'];
const sessions = new Map();

// ---------- which debuggers does this computer have? ----------
let dapCmd; // ['xcrun', 'lldb-dap'] | ['lldb-dap'] | ['gdb', '-i=dap'] | null
function findDap() {
  if (dapCmd !== undefined) return dapCmd;
  const ok = (cmd, args) => { try { return spawnSync(cmd, args, { stdio: 'ignore', timeout: 6000 }).status === 0; } catch { return false; } };
  if (process.platform === 'darwin' && ok('xcrun', ['-f', 'lldb-dap'])) dapCmd = ['xcrun', 'lldb-dap'];
  else if (ok('lldb-dap', ['--help'])) dapCmd = ['lldb-dap'];
  else if (ok('lldb-vscode', ['--help'])) dapCmd = ['lldb-vscode'];
  else {
    try {
      const v = spawnSync('gdb', ['--version'], { encoding: 'utf8', timeout: 6000 }).stdout || '';
      const major = Number((/GNU gdb[^\d]*(\d+)/.exec(v) || [])[1]);
      dapCmd = major >= 14 ? ['gdb', '-q', '-i=dap'] : null;
    } catch { dapCmd = null; }
  }
  return dapCmd;
}
export function debugSupport() {
  const dap = findDap();
  const j = javaTools();
  return {
    python: toolAvailable('python'), js: true, java: j.javac && j.java,
    c: Boolean(dap) && toolAvailable('c'), cpp: Boolean(dap) && toolAvailable('cpp'),
    cDebugger: dap ? dap.join(' ') : null,
  };
}

// ---------- the session ----------
class Session {
  constructor(owner, lang) {
    this.id = randomUUID(); this.owner = owner; this.lang = lang;
    this.status = 'starting'; this.version = 0; this.output = ''; this.outputDropped = 0;
    this.paused = null; this.exitCode = null; this.message = ''; this.exception = null;
    this.waiters = []; this.pending = new Map(); this.reqSeq = 0;
    this.createdAt = Date.now(); this.touched = Date.now();
    this.dir = null; this.kill = () => {}; this.send = () => {};
  }
  bump() { this.version++; const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }
  addOutput(stream, text) {
    if (!text) return;
    this.output += text;
    if (this.output.length > MAX_OUTPUT) { const cut = this.output.length - MAX_OUTPUT; this.output = this.output.slice(cut); this.outputDropped += cut; }
    this.bump();
  }
  setPaused(p) { this.status = 'paused'; this.paused = p; this.bump(); }
  setRunning() { if (this.status === 'exited' || this.status === 'error') return; this.status = 'running'; this.paused = null; this.bump(); }
  finish(code, message) {
    if (this.status === 'exited' || this.status === 'error') return;
    this.exitCode = code; this.status = message ? 'error' : 'exited'; if (message) this.message = message; this.paused = null; this.bump();
    for (const [, p] of this.pending) p.resolve(null);
    this.pending.clear();
    setTimeout(() => this.cleanup(), 2000);
  }
  cleanup() { if (this.dir) { rm(this.dir, { recursive: true, force: true }).catch(() => {}); this.dir = null; } }
  state(outFrom = 0) {
    const start = Math.max(0, outFrom - this.outputDropped);
    return { id: this.id, lang: this.lang, status: this.status, version: this.version, paused: this.paused, exitCode: this.exitCode, message: this.message, exception: this.exception,
      output: this.output.slice(start), outputEnd: this.outputDropped + this.output.length };
  }
  // A request that needs an answer from the driver (variables of an object, scopes of another frame).
  ask(kind, arg) {
    if (this.status !== 'paused') return Promise.resolve(null);
    const req = String(++this.reqSeq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(req); resolve(null); }, 6000);
      this.pending.set(req, { resolve: (v) => { clearTimeout(timer); resolve(v); } });
      this.send(`${kind}\t${req}\t${arg}`);
    });
  }
  answer(req, value) { const p = this.pending.get(String(req)); if (p) { this.pending.delete(String(req)); p.resolve(value); } }
}

// Driver events (Python, JavaScript, Java speak the same little protocol).
function onDriverEvent(s, e) {
  if (e.event === 'paused') s.setPaused({ reason: e.reason, file: e.file, line: e.line, frames: e.frames ?? [], scopes: e.scopes ?? [], message: e.message });
  else if (e.event === 'vars') s.answer(e.req, e.vars ?? []);
  else if (e.event === 'scopes') s.answer(e.req, e.scopes ?? []);
  else if (e.event === 'output') s.addOutput(e.stream, e.text);
  else if (e.event === 'ready') { if (s.status === 'starting') s.setRunning(); }
  else if (e.event === 'exception') { s.exception = { message: e.message, file: e.file, line: e.line }; s.bump(); }
  else if (e.event === 'error') { s.exception = e.file ? { message: e.message, file: e.file, line: e.line } : null; s.message = e.message; s.bump(); }
  else if (e.event === 'exited') s.finish(e.code ?? 0);
}
function lineReader(stream, onLine) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(l); } });
}

// Spawns a process with the same limits as a normal run (CPU time, file size, process count; macOS sandbox without network).
async function spawnLimited(cmd, args, { cwd, extraFds = 0, sandbox = true, cpuSeconds = 60, allowLocalNet = false }) {
  const profile = sandbox ? await sandboxProfile() : null;
  const limits = `ulimit -t ${cpuSeconds} 2>/dev/null; ulimit -f 16384 2>/dev/null; ulimit -u ${processLimit()} 2>/dev/null; exec "$@"`;
  let argv;
  if (IS_WIN) argv = [cmd, ...args];
  else {
    const base = ['bash', '-c', limits, 'bash', cmd, ...args];
    const prof = profile && allowLocalNet ? `${profile}(allow network* (local ip "localhost:*"))(allow network* (remote ip "localhost:*"))` : profile;
    argv = prof ? ['sandbox-exec', '-p', prof, ...base] : base;
  }
  const stdio = ['pipe', 'pipe', 'pipe', ...Array(extraFds).fill('pipe')];
  const p = spawn(argv[0], argv.slice(1), { cwd, env: { ...SAFE_ENV, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' }, detached: !IS_WIN, stdio, windowsHide: true, ...DROP });
  const kill = () => {
    if (IS_WIN) { try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch { /* gone */ } return; }
    try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  };
  return { p, kill };
}

// Writes the program to a fresh folder. Returns { dir, files, entry } (entry = path of the main file inside dir).
async function prepare(lang, { code, files, entry }) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'byterush-dbg-')));
  await chmod(dir, 0o777);
  let list;
  if (Array.isArray(files)) {
    const c = cleanFiles(files, entry);
    if (c.error) { await rm(dir, { recursive: true, force: true }); return { error: c.error }; }
    list = c.files; entry = c.entry;
  } else {
    if (typeof code !== 'string' || !code.trim()) { await rm(dir, { recursive: true, force: true }); return { error: 'The editor is empty - write some code first.' }; }
    const name = { python: 'main.py', js: 'main.js', c: 'main.c', cpp: 'main.cpp', java: `${(/public\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)/.exec(code) || [])[1] || 'Main'}.java` }[lang];
    list = [{ path: name, content: code }]; entry = name;
  }
  await writeFiles(dir, list);
  return { dir, files: list, entry, single: !Array.isArray(files) };
}
const bpArg = (bps) => Object.entries(bps).map(([f, ls]) => `${f}|${ls.join(',')}`).join(';');

// ---------- Python ----------
async function startPython(s, w, stdin, bps, stopOnEntry) {
  const { p, kill } = await spawnLimited(PY, ['-u', path.join(HERE, 'pydbg.py'), '3', '4', w.dir, w.entry, stopOnEntry ? '1' : '0'], { cwd: w.dir, extraFds: 2 });
  wireDriver(s, p, kill, (line) => p.stdio[4].write(line + '\n'), p.stdio[3]);
  for (const [f, ls] of Object.entries(bps)) s.send(`bp\t${f}\t${ls.join(',')}`);
  p.stdin.on('error', () => {}); p.stdin.end(stdin);
}
// ---------- JavaScript ----------
async function startJs(s, w, stdin, bps, stopOnEntry) {
  const { p, kill } = await spawnLimited(process.execPath, ['--max-old-space-size=256', path.join(HERE, 'jsdbg.cjs'), '3', '4', w.dir, w.entry, stopOnEntry ? '1' : '0', bpArg(bps)], { cwd: w.dir, extraFds: 2 });
  wireDriver(s, p, kill, (line) => p.stdio[4].write(line + '\n'), p.stdio[3]);
  p.stdin.on('error', () => {}); p.stdin.end(stdin);
}
function wireDriver(s, p, kill, write, events) {
  s.kill = kill;
  s.send = (line) => { try { write(line); } catch { /* gone */ } };
  for (const fd of [3, 4]) p.stdio[fd]?.on?.('error', () => {});
  lineReader(events, (l) => { try { onDriverEvent(s, JSON.parse(l)); } catch { /* not ours */ } });
  p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
  p.stdout.on('data', (d) => s.addOutput('stdout', d));
  p.stderr.on('data', (d) => s.addOutput('stderr', d));
  p.on('error', (e) => s.finish(null, `The debugger could not start: ${e.message}`));
  p.on('close', (code, sig) => s.finish(code ?? (sig ? 137 : 0)));
}

// ---------- Java ----------
let jdiReady = null;
function jdiDir() {
  if (!jdiReady) jdiReady = (async () => {
    const out = path.join(tmpdir(), 'byterush-jdi-v1');
    const cls = path.join(out, 'JdiDriver.class');
    const src = path.join(HERE, 'JdiDriver.java');
    try { if ((await stat(cls)).mtimeMs >= (await stat(src)).mtimeMs) return out; } catch { /* not built yet */ }
    await mkdir(out, { recursive: true });
    const r = await sandboxedExec('javac', ['-J-Xmx256m', '-nowarn', '-d', out, src], { cwd: out, timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(/package com\.sun\.jdi does not exist|module not found|jdk\.jdi/.test(r.stderr) ? 'This Java has no debugger module (jdk.jdi). Install a full JDK from https://adoptium.net.' : `The Java debugger could not be prepared: ${r.stderr.slice(0, 300)}`);
    return out;
  })().catch((e) => { jdiReady = null; throw e; });
  return jdiReady;
}
async function startJava(s, w, stdin, bps, stopOnEntry, signal) {
  const javaFiles = w.files.filter((f) => f.path.endsWith('.java')).map((f) => f.path);
  if (!w.entry.endsWith('.java')) return { error: 'The main file of a Java project must be a .java file.' };
  const c = await sandboxedExec('javac', ['-J-Xmx192m', '-g', '-encoding', 'UTF-8', '-d', '.', ...javaFiles], { cwd: w.dir, timeoutMs: COMPILE_TIMEOUT(), signal });
  if (c.spawnError) return { error: "Java isn't installed on this computer (javac was not found)." };
  if (c.code !== 0) return { compile: { status: 'compile_error', stderr: c.stderr, errors: parseCompilerErrors(c.stderr, w.single) } };
  const driver = await jdiDir();
  const mainCls = javaMainClass(w.entry, w.files.find((f) => f.path === w.entry).content);
  const { p, kill } = await spawnLimited('java', ['-Xmx128m', '-XX:+UseSerialGC', '-cp', driver, 'JdiDriver', w.dir, mainCls, stopOnEntry ? '1' : '0', bpArg(bps), javaFiles.join(';'),
    '-Xmx128m -Xss1m -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Dfile.encoding=UTF-8'], { cwd: w.dir, cpuSeconds: 120, allowLocalNet: true });
  s.kill = kill;
  s.send = (line) => { try { p.stdin.write(line + '\n'); } catch { /* gone */ } };
  p.stdin.on('error', () => {});
  // the program's input first, then the end marker, then commands
  const text = stdin.endsWith('\n') || !stdin ? stdin : stdin + '\n';
  p.stdin.write(text + '\u0000END\n');
  lineReader(p.stdout, (l) => { try { onDriverEvent(s, JSON.parse(l)); } catch { s.addOutput('stdout', l + '\n'); } });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (d) => { if (!/^Listening for transport|^ERROR: transport error/.test(d)) s.addOutput('stderr', d); });
  p.on('error', (e) => s.finish(null, `The debugger could not start: ${e.message}`));
  p.on('close', (code) => s.finish(code ?? 0));
  return {};
}

// ---------- C / C++ (Debug Adapter Protocol) ----------
const STDIO_SHIM = `#include <stdio.h>
#include <stdlib.h>
/* Added by ByteRush for debugging only: the program reads its input from a file and writes its output to files. */
__attribute__((constructor)) static void byterush_debug_stdio(void) {
  const char *i = getenv("BYTERUSH_STDIN"), *o = getenv("BYTERUSH_STDOUT"), *e = getenv("BYTERUSH_STDERR");
  if (i && *i) freopen(i, "r", stdin);
  if (o && *o) { freopen(o, "w", stdout); setvbuf(stdout, NULL, _IONBF, 0); }
  if (e && *e) { freopen(e, "w", stderr); setvbuf(stderr, NULL, _IONBF, 0); }
}
`;
async function startNative(s, w, stdin, bps, stopOnEntry, signal) {
  const dap = findDap();
  if (!dap) return { error: process.platform === 'darwin' ? 'Debugging C and C++ needs Apple\'s Command Line Tools (they include lldb). Open Terminal and run: xcode-select --install' : 'Debugging C and C++ needs lldb-dap (LLVM) or gdb 14 or newer. For example: sudo apt install lldb   or   sudo apt install gdb' };
  const lang = s.lang;
  const srcs = w.files.map((f) => f.path).filter((p) => (lang === 'c' ? /\.c$/ : /\.(cpp|cc|cxx|c)$/).test(p));
  if (!srcs.length) return { error: `The project has no ${lang === 'c' ? 'C' : 'C++'} source files.` };
  const shim = lang === 'c' ? '__byterush_stdio.c' : '__byterush_stdio.cpp';
  await writeFile(path.join(w.dir, shim), STDIO_SHIM);
  const exe = IS_WIN ? 'main.exe' : 'main';
  const incs = [...new Set(w.files.map((f) => f.path.split('/').slice(0, -1).join('/')).filter(Boolean))].flatMap((d) => ['-I', d]);
  const args = [...(lang === 'c' ? ['-std=gnu17'] : ['-std=gnu++17']), '-g', '-O0', '-I', '.', ...incs, '-o', exe, ...srcs, shim, ...(lang === 'c' ? ['-lm'] : [])];
  const c = await sandboxedExec(lang === 'c' ? 'gcc' : 'g++', args, { cwd: w.dir, timeoutMs: COMPILE_TIMEOUT(), limitMemory: true, signal });
  if (c.spawnError) return { error: `The ${lang === 'c' ? 'C' : 'C++'} compiler was not found.` };
  if (c.code !== 0) return { compile: { status: 'compile_error', stderr: c.stderr, errors: parseCompilerErrors(c.stderr.replace(/^.*__byterush_stdio.*$/gm, ''), w.single) } };
  await writeFile(path.join(w.dir, '.stdin'), stdin);
  const outFile = path.join(w.dir, '.stdout'); const errFile = path.join(w.dir, '.stderr');
  await writeFile(outFile, ''); await writeFile(errFile, '');
  // The debugger itself can't run inside the macOS sandbox (it must control another process), so only the resource limits apply.
  const { p, kill } = await spawnLimited(dap[0], dap.slice(1), { cwd: w.dir, sandbox: false, cpuSeconds: 300 });
  s.kill = kill;
  // Follow the output files while the program runs.
  const tails = [[outFile, 'stdout'], [errFile, 'stderr']].map(([f, stream]) => ({ f, stream, pos: 0 }));
  const readTails = async () => { for (const t of tails) { try { const h = await fsOpen(t.f, 'r'); const { size } = await h.stat(); if (size > t.pos) { const buf = Buffer.alloc(Math.min(size - t.pos, 65536)); const { bytesRead } = await h.read(buf, 0, buf.length, t.pos); t.pos += bytesRead; s.addOutput(t.stream, buf.slice(0, bytesRead).toString('utf8')); } await h.close(); } catch { /* not there yet */ } } };
  const tailTimer = setInterval(() => void readTails(), 150);
  let seq = 1; let threadId = null; let buf = Buffer.alloc(0); const waiting = new Map();
  const send = (command, args = {}) => new Promise((resolve) => {
    const id = seq++; waiting.set(id, resolve);
    const m = JSON.stringify({ seq: id, type: 'request', command, arguments: args });
    try { p.stdin.write(`Content-Length: ${Buffer.byteLength(m)}\r\n\r\n${m}`); } catch { resolve({ success: false }); }
  });
  p.stdin.on('error', () => {});
  const absFile = (f) => path.join(w.dir, ...f.split('/'));
  const relFile = (abs) => { if (!abs) return null; const r = path.relative(w.dir, abs); return r.startsWith('..') || path.isAbsolute(r) || /^__byterush_stdio\.c(pp)?$/.test(r) ? null : r.split(path.sep).join('/'); };
  const setBreaks = (file, lines) => send('setBreakpoints', { source: { path: absFile(file) }, breakpoints: lines.map((line) => ({ line })), lines });
  const varRefs = new Map(); let refSeq = 0;
  const describe = (v) => { let ref = null; if (v.variablesReference) { ref = String(++refSeq); varRefs.set(ref, v.variablesReference); } return { name: v.name, value: v.value, type: v.type ?? '', ref }; };
  let frames = [];
  const scopesFor = async (i) => {
    const f = frames[i]; if (!f) return [];
    const sc = await send('scopes', { frameId: f.id });
    const out = [];
    for (const x of (sc.body?.scopes ?? []).filter((x) => !/register/i.test(x.name))) {
      const v = await send('variables', { variablesReference: x.variablesReference });
      const isLocal = /local/i.test(x.name);
      // Globals: only the program's own (not the C/C++ library's internals such as std::__1::...)
      const vars = (v.body?.variables ?? []).filter((y) => isLocal || !/::|^__|^_[A-Z]/.test(y.name)).slice(0, 200).map(describe);
      if (vars.length || /local/i.test(x.name)) out.push({ name: /local/i.test(x.name) ? 'Locals' : x.name, vars });
    }
    return out;
  };
  const onStopped = async (body) => {
    threadId = body.threadId ?? threadId;
    varRefs.clear(); refSeq = 0;
    await readTails();
    const st = await send('stackTrace', { threadId, startFrame: 0, levels: 40 });
    frames = (st.body?.stackFrames ?? []).filter((f) => relFile(f.source?.path));
    if (!frames.length) { await send('stepOut', { threadId }); return; } // inside the C library: come back to the program
    const REASONS = { breakpoint: 'breakpoint', 'function breakpoint': 'breakpoint', step: 'step', pause: 'pause', exception: 'exception', signal: 'exception', entry: 'entry' };
    const reason = stopOnEntryPending ? 'entry' : REASONS[body.reason] ?? 'step';
    s.setPaused({ reason, file: relFile(frames[0].source.path), line: frames[0].line, frames: frames.map((f) => ({ name: f.name.replace(/\(.*$/, ''), file: relFile(f.source.path), line: f.line })), scopes: await scopesFor(0), message: reason === 'exception' ? body.text || body.description : undefined });
    stopOnEntryPending = false;
  };
  let stopOnEntryPending = stopOnEntry;
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n'); if (h < 0) break;
      const len = Number((/Content-Length: (\d+)/i.exec(buf.slice(0, h).toString()) || [])[1]);
      if (!len || buf.length < h + 4 + len) break;
      let msg; try { msg = JSON.parse(buf.slice(h + 4, h + 4 + len).toString('utf8')); } catch { msg = null; }
      buf = buf.slice(h + 4 + len);
      if (!msg) continue;
      if (msg.type === 'response') { const r = waiting.get(msg.request_seq); if (r) { waiting.delete(msg.request_seq); r(msg); } continue; }
      if (msg.type !== 'event') continue;
      if (msg.event === 'initialized') void (async () => {
        for (const [f, ls] of Object.entries(bps)) await setBreaks(f, ls);
        if (stopOnEntry) await send('setFunctionBreakpoints', { breakpoints: [{ name: 'main' }] });
        await send('configurationDone');
        s.setRunning();
      })();
      else if (msg.event === 'stopped') void onStopped(msg.body ?? {});
      else if (msg.event === 'continued') s.setRunning();
      else if (msg.event === 'output' && msg.body?.category === 'stdout') s.addOutput('stdout', String(msg.body.output).replace(/\r\n/g, '\n'));
      else if (msg.event === 'exited') { void readTails().then(() => s.finish(msg.body?.exitCode ?? 0)); }
      else if (msg.event === 'terminated') { void readTails().then(() => s.finish(s.exitCode ?? 0)); }
    }
  });
  p.stderr.on('data', () => {});
  p.on('close', () => { clearInterval(tailTimer); void readTails().then(() => s.finish(s.exitCode ?? 0)); });
  p.on('error', (e) => s.finish(null, `The debugger could not start: ${e.message}`));
  // Commands from the browser
  s.send = (line) => {
    const [op, a, b] = line.split('\t');
    if (op === 'continue') { if (stopOnEntry) void send('setFunctionBreakpoints', { breakpoints: [] }); void send('continue', { threadId }); }
    else if (op === 'next') void send('next', { threadId });
    else if (op === 'stepIn') void send('stepIn', { threadId });
    else if (op === 'stepOut') void send('stepOut', { threadId });
    else if (op === 'pause') void send('pause', { threadId: threadId ?? 1 });
    else if (op === 'bp') void setBreaks(a, (b || '').split(',').map(Number).filter((x) => x > 0));
    else if (op === 'vars') void (async () => { const ref = varRefs.get(b); const v = ref ? await send('variables', { variablesReference: ref }) : null; s.answer(a, (v?.body?.variables ?? []).slice(0, 200).map(describe)); })();
    else if (op === 'scopes') void (async () => s.answer(a, await scopesFor(Number(b))))();
  };
  const init = await send('initialize', { adapterID: dap[0] === 'gdb' ? 'gdb' : 'lldb-dap', clientID: 'byterush', clientName: 'ByteRush', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsRunInTerminalRequest: false });
  if (init.success === false) return { error: `The debugger could not start: ${init.message || 'unknown error'}` };
  const env = { BYTERUSH_STDIN: path.join(w.dir, '.stdin'), BYTERUSH_STDOUT: outFile, BYTERUSH_STDERR: errFile };
  void send('launch', { program: path.join(w.dir, exe), cwd: w.dir, args: [], env: dap[0] === 'gdb' ? env : Object.entries(env).map(([k, v]) => `${k}=${v}`), stopOnEntry: false, stopAtBeginningOfMainSubprogram: false })
    .then((r) => { if (r.success === false) s.finish(null, `The debugger could not start the program: ${r.message || 'unknown error'}`); });
  return {};
}

// ---------- public API ----------
export async function startSession({ owner, lang, code, files, entry, stdin = '', breakpoints = {}, stopOnEntry = false, signal }) {
  if (!DEBUG_LANGS.includes(lang)) return { error: 'Debugging is available for Python, JavaScript, Java, C and C++.' };
  const mine = [...sessions.values()].filter((x) => x.owner === owner && !['exited', 'error'].includes(x.status));
  for (const old of mine.slice(0, Math.max(0, mine.length - MAX_PER_OWNER + 1))) stopSession(old.id, owner); // one new session replaces the oldest
  const w = await prepare(lang, { code, files, entry });
  if (w.error) return { error: w.error };
  const bps = {};
  for (const [f, ls] of Object.entries(breakpoints && typeof breakpoints === 'object' ? breakpoints : {})) {
    const file = w.single ? w.entry : f;
    if (!w.files.some((x) => x.path === file) || !Array.isArray(ls)) continue;
    bps[file] = [...new Set(ls.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 100000))].slice(0, 100);
  }
  const s = new Session(owner, lang);
  s.dir = w.dir; s.single = w.single; s.entry = w.entry;
  sessions.set(s.id, s);
  let r = {};
  try {
    if (lang === 'python') { if (!toolAvailable('python')) r = { error: "Python isn't installed on this computer." }; else await startPython(s, w, stdin, bps, stopOnEntry); }
    else if (lang === 'js') await startJs(s, w, stdin, bps, stopOnEntry);
    else if (lang === 'java') r = await startJava(s, w, stdin, bps, stopOnEntry, signal);
    else r = await startNative(s, w, stdin, bps, stopOnEntry, signal);
  } catch (e) { r = { error: e.message || 'The debugger could not start.' }; }
  if (r.error || r.compile) { sessions.delete(s.id); s.kill(); s.cleanup(); return r; }
  return { session: s };
}

export function getSession(id, owner) { const s = sessions.get(id); return s && s.owner === owner ? s : null; }
export function stopSession(id, owner) {
  const s = getSession(id, owner);
  if (!s) return false;
  s.kill(); s.finish(s.exitCode ?? null);
  setTimeout(() => sessions.delete(id), 60_000);
  return true;
}
// Waits (up to waitMs) until the session changes after `version`, then returns its state.
export function waitFor(s, version, waitMs = 20_000) {
  s.touched = Date.now();
  if (s.version > version) return Promise.resolve();
  return new Promise((resolve) => { const t = setTimeout(resolve, waitMs); s.waiters.push(() => { clearTimeout(t); resolve(); }); });
}
export function command(s, op, args = {}) {
  s.touched = Date.now();
  if (['exited', 'error'].includes(s.status)) return { error: 'The program has finished. Start debugging again.' };
  if (['continue', 'next', 'stepIn', 'stepOut'].includes(op)) { if (s.status !== 'paused') return { error: 'The program is running. Press Pause first.' }; s.setRunning(); s.send(op); return {}; }
  if (op === 'pause') { if (s.status === 'running') s.send('pause'); return {}; }
  if (op === 'breakpoints') {
    const file = s.single ? s.entry : typeof args.file === 'string' ? args.file : '';
    const lines = Array.isArray(args.lines) ? args.lines.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100) : [];
    if (!/^[\w.\- +()/]{1,200}$/.test(file)) return { error: 'Bad file.' };
    s.send(`bp\t${file}\t${lines.join(',')}`); return {};
  }
  return { error: 'Unknown command.' };
}

// Dry-run table: runs the program under the real debugger, stepping line by line (into functions too, so loops, conditions,
// calls and recursion all show), and records the line, the function, the variables and new output at every step.
const HIDDEN_SCOPES = new Set(['Globals', 'Static', 'Script']);
export async function recordTrace({ owner, lang, code, files, entry, stdin = '', maxSteps = 150 }) {
  const limit = Math.min(400, Math.max(10, Number(maxSteps) || 150));
  const r = await startSession({ owner, lang, code, files, entry, stdin, breakpoints: {}, stopOnEntry: true });
  if (!r.session) return r;
  const s = r.session;
  const sources = new Map((Array.isArray(files) ? files : [{ path: s.entry, content: code }]).map((f) => [f.path, String(f.content ?? '').split('\n')]));
  const steps = []; let outSeen = 0; let truncated = false; let seen = -1; let v = -1;
  const deadline = Date.now() + 30_000;
  try {
    while (Date.now() < deadline) {
      await waitFor(s, v, 3000);
      v = s.version;
      if (s.status === 'paused' && s.version !== seen) {
        seen = s.version;
        const p = s.paused;
        const scopes = p.scopes.filter((sc) => !HIDDEN_SCOPES.has(sc.name) || p.scopes.every((x) => HIDDEN_SCOPES.has(x.name)));
        const vars = {};
        for (const sc of scopes) for (const v of sc.vars) if (!(v.name in vars) && v.name !== 'this') vars[v.name] = v.value;
        const out = s.output.slice(Math.max(0, outSeen - s.outputDropped)); outSeen = s.outputDropped + s.output.length;
        if (steps.length) steps[steps.length - 1].output = out; // output printed by the previous step
        const lines = sources.get(p.file) ?? sources.get(s.entry) ?? [];
        steps.push({ n: steps.length + 1, file: p.file, line: p.line, code: (lines[p.line - 1] ?? '').trim().slice(0, 160), fn: p.frames[0]?.name ?? '', depth: p.frames.length, vars, output: '' });
        if (steps.length >= limit) { truncated = true; break; }
        s.setRunning(); v = s.version; s.send('stepIn');
      } else if (s.status === 'exited' || s.status === 'error') break;
    }
    if (Date.now() >= deadline) truncated = true;
    await new Promise((res) => setTimeout(res, 120));
    if (steps.length) steps[steps.length - 1].output = s.output.slice(Math.max(0, outSeen - s.outputDropped));
    return { trace: { steps, truncated, output: s.output, exitCode: s.exitCode, message: s.exception?.message || (s.status === 'error' ? s.message : '') } };
  } finally { stopSession(s.id, owner); }
}

// Housekeeping: stop sessions nobody is watching.
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (!['exited', 'error'].includes(s.status) && (now - s.touched > IDLE_MS || now - s.createdAt > MAX_MS)) { s.kill(); s.finish(null, 'The debug session was stopped because it was idle for too long.'); }
    if (['exited', 'error'].includes(s.status) && now - s.touched > 5 * 60_000) sessions.delete(s.id);
  }
}, 30_000).unref();
process.on('exit', () => { for (const s of sessions.values()) s.kill(); });
