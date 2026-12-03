// ByteRush JavaScript debugger driver. The learner's program runs on the main thread; a worker thread controls it through
// Node's built-in inspector (inspector.Session.connectToMainThread), so no network port is ever opened.
// Events go out on fd EVT and commands come in on fd CMD, one per line (tab-separated), exactly like the Python driver.
'use strict';
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');

if (isMainThread) {
  const [evtFd, cmdFd, root, main, entry, bps] = process.argv.slice(2);
  // input() / inputAll() read the program's standard input, like in the normal Playground.
  let data = '';
  try { data = fs.readFileSync(0, 'utf8'); } catch { /* no input */ }
  const lines = data.split(/\r?\n/); if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let n = 0;
  globalThis.input = () => (n < lines.length ? lines[n++] : null);
  globalThis.inputAll = () => data;
  const w = new Worker(__filename, { workerData: { evtFd: Number(evtFd), cmdFd: Number(cmdFd), root, main, entry: entry === '1', bps: bps || '' } });
  w.on('error', (e) => { try { fs.writeSync(Number(evtFd), JSON.stringify({ event: 'error', message: `Debugger failed: ${e.message}` }) + '\n'); } catch { /* gone */ } process.exit(1); });
  // Wait (without blocking: the inspector needs this thread's event loop) until the controller has set the breakpoints.
  w.once('message', () => {
    w.unref(); // when the program ends, the process ends
    const file = path.join(root, ...main.split('/'));
    try { require(file); }
    catch (e) { console.error(e && e.stack ? e.stack : String(e)); process.exitCode = 1; }
  });
} else {
  const { Session } = require('node:inspector');
  const { pathToFileURL } = require('node:url');
  const { evtFd, cmdFd, root, main, entry, bps } = workerData;
  setInterval(() => {}, 1 << 30); // pending inspector replies don't keep a worker alive; the main thread decides when the process ends
  const send = (o) => { try { fs.writeSync(evtFd, JSON.stringify(o) + '\n'); } catch { process.exit(0); } };
  const s = new Session();
  s.connectToMainThread();
  const post = (method, params = {}) => new Promise((resolve, reject) => s.post(method, params, (e, r) => (e ? reject(e) : resolve(r))));
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fileRe = (rel) => { const abs = path.join(root, ...rel.split('/')); return `^(${esc(pathToFileURL(abs).href)}|${esc(abs)})$`; };
  const toRel = (url) => { if (!url || !(url.startsWith('file://') || path.isAbsolute(url))) return null; let p = url.startsWith('file://') ? decodeURIComponent(new URL(url).pathname) : url; if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) p = p.slice(1); const r = path.relative(root, p); return r.startsWith('..') || path.isAbsolute(r) ? null : r.split(path.sep).join('/'); };
  const bpIds = new Map(); // file -> [breakpointId]
  const scripts = new Map(); // scriptId -> url (paused call frames often leave their url empty)
  s.on('Debugger.scriptParsed', ({ params }) => { if (params.url) scripts.set(params.scriptId, params.url); });
  const urlOf = (f) => f.url || scripts.get(f.location?.scriptId) || '';
  let internalSteps = 0;
  let paused = null; let refs = new Map(); let refSeq = 0;
  const HIDE = new Set(['exports', 'require', 'module', '__filename', '__dirname']);

  async function setBreaks(file, list) {
    for (const id of bpIds.get(file) ?? []) await post('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => {});
    const ids = [];
    for (const ln of String(list).split(',').map(Number).filter((x) => x > 0)) {
      try { const r = await post('Debugger.setBreakpointByUrl', { urlRegex: fileRe(file), lineNumber: ln - 1 }); ids.push(r.breakpointId); } catch { /* ignore */ }
    }
    bpIds.set(file, ids);
  }
  const prevVal = (p) => (p.type === 'string' ? JSON.stringify(p.value) : p.value ?? p.type);
  const preview = (o) => {
    if (o.type === 'undefined') return 'undefined';
    if (o.preview && o.subtype === 'array') return `[${o.preview.properties.filter((p) => /^\d+$/.test(p.name)).map(prevVal).join(', ')}${o.preview.overflow ? ', …' : ''}]`;
    if (o.preview && o.type === 'object' && !o.subtype && (o.className === 'Object' || !o.className)) return `{${o.preview.properties.map((p) => `${p.name}: ${prevVal(p)}`).join(', ')}${o.preview.overflow ? ', …' : ''}}`;
    if (o.preview && (o.subtype === 'map' || o.subtype === 'set')) return `${o.description}`;
    if (o.subtype === 'null') return 'null';
    if (o.type === 'string') return JSON.stringify(o.value.length > 160 ? o.value.slice(0, 160) + '…' : o.value);
    if ('value' in o && o.type !== 'object') return String(o.value);
    return o.description ?? o.type;
  };
  const describe = (name, o) => {
    let ref = null;
    if (o.objectId && (o.type === 'object' || o.type === 'function') && o.subtype !== 'null' && o.type !== 'function') { ref = String(++refSeq); refs.set(ref, o.objectId); }
    return { name, value: preview(o), type: o.subtype || o.type, ref };
  };
  async function props(objectId, own = true) {
    const r = await post('Runtime.getProperties', { objectId, ownProperties: own, generatePreview: true });
    return r.result.filter((p) => p.value && p.enumerable !== false && !HIDE.has(p.name)).slice(0, 200).map((p) => describe(p.name, p.value));
  }
  async function scopes(i) {
    const f = paused?.callFrames?.[i];
    if (!f) return [];
    const out = [];
    for (const sc of f.scopeChain) {
      if (!['local', 'block', 'closure', 'catch', 'script'].includes(sc.type)) continue;
      const vars = (await props(sc.object.objectId)).filter((v) => !(v.name === 'arguments'));
      if (sc.type === 'closure' && f.functionName === '' && !vars.length) continue;
      if (vars.length || sc.type === 'local') out.push({ name: { local: 'Locals', block: 'Block', closure: 'Closure', catch: 'Catch', script: 'Script' }[sc.type], vars });
    }
    if (f.this && f.this.type === 'object' && f.this.className && f.this.className !== 'Object' && f.this.className !== 'global') out.unshift({ name: 'this', vars: [describe('this', f.this)] });
    return out;
  }

  s.on('Debugger.paused', async ({ params }) => {
    paused = params; refs = new Map(); refSeq = 0;
    const frames = params.callFrames.map((f) => ({ name: f.functionName || '(anonymous)', file: toRel(urlOf(f)), line: f.location.lineNumber + 1 })).filter((f) => f.file);
    // Paused inside Node's own code (e.g. Pause pressed while waiting for a timer): step a little to reach the learner's code.
    if (!frames.length) {
      if (params.reason === 'debugCommand' && ++internalSteps < 300) await post('Debugger.stepInto').catch(() => {});
      else { internalSteps = 0; await post('Debugger.resume').catch(() => {}); }
      return;
    }
    internalSteps = 0;
    const reason = params.reason === 'other' && params.hitBreakpoints?.length ? 'breakpoint' : params.reason === 'other' ? 'step' : params.reason === 'debugCommand' ? 'pause' : params.reason === 'exception' || params.reason === 'promiseRejection' ? 'exception' : params.reason;
    let sc = [];
    try { sc = await scopes(params.callFrames.findIndex((f) => toRel(urlOf(f)))); } catch { /* ignore */ }
    const entryIds = bpIds.get('__entry') ?? [];
    const atEntry = params.hitBreakpoints?.some((id) => entryIds.includes(id));
    if (atEntry) { for (const id of entryIds) await post('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => {}); bpIds.delete('__entry'); }
    send({ event: 'paused', reason: atEntry ? 'entry' : params.hitBreakpoints?.length ? 'breakpoint' : reason, file: frames[0].file, line: frames[0].line, frames, scopes: sc });
  });
  s.on('Debugger.resumed', () => { paused = null; });

  const frameIndex = (i) => { const real = (paused?.callFrames ?? []).map((f, k) => (toRel(urlOf(f)) ? k : -1)).filter((k) => k >= 0); return real[i] ?? 0; };
  async function command(parts) {
    const op = parts[0];
    try {
      if (op === 'continue') await post('Debugger.resume');
      else if (op === 'next') await post('Debugger.stepOver');
      else if (op === 'stepIn') await post('Debugger.stepInto');
      else if (op === 'stepOut') await post('Debugger.stepOut');
      else if (op === 'pause') await post('Debugger.pause');
      else if (op === 'bp') await setBreaks(parts[1], parts[2] ?? '');
      else if (op === 'vars') send({ event: 'vars', req: parts[1], vars: refs.has(parts[2]) ? await props(refs.get(parts[2])) : [] });
      else if (op === 'scopes') send({ event: 'scopes', req: parts[1], scopes: await scopes(frameIndex(Number(parts[2]))) });
    } catch (e) { if (op === 'vars' || op === 'scopes') send({ event: op, req: parts[1], [op]: [], error: e.message }); }
  }

  (async () => {
    await post('Debugger.enable');
    await post('Debugger.setBlackboxPatterns', { patterns: ['^node:', '/node_modules/', 'jsdbg\\.cjs$', '^internal/'] }).catch(() => {});
    await post('Debugger.setPauseOnExceptions', { state: 'uncaught' }).catch(() => {});
    for (const item of bps ? bps.split(';') : []) { const [file, list] = item.split('|'); if (file) await setBreaks(file, list || ''); }
    if (entry) await post('Debugger.setBreakpointByUrl', { urlRegex: fileRe(main), lineNumber: 0 }).then((r) => bpIds.set('__entry', [r.breakpointId])).catch(() => {});
    send({ event: 'ready' });
    // Commands arrive on the command pipe; read it without blocking this worker (it must keep receiving inspector events).
    let buf = '';
    // A socket handle, not an fs stream: a blocking fs read would keep the process alive after the program ends.
    const stream = new (require('node:net').Socket)({ fd: cmdFd, readable: true, writable: false });
    stream.setEncoding('utf8'); stream.on('error', () => {}); stream.unref();
    stream.on('data', async (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) await command(line.split('\t')); }
    });
    parentPort.postMessage('ready');
  })().catch((e) => { send({ event: 'error', message: `Debugger failed to start: ${e.message}` }); parentPort.postMessage('ready'); });
}
