// Project Intelligence engine: builds a structured understanding of one project from real parsers.
//   Python -> pyintel.py (ast + symtable)   JavaScript -> jsintel.js (acorn, scope analysis)
//   Java   -> JavaIntel.java (javac's tree API) + javac -Xlint      C / C++ -> cintel.js (clang AST + compiler warnings)
// Each file's result is cached by size and modification time, so after a change only edited files are parsed again;
// the project-wide picture (imports, call graph, problems) is rebuilt from the cache, which is fast.
// Project code is only parsed, never run, and never leaves the computer here.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from '../dataDir.js';
import { projectDir } from '../projects.js';
import { sandboxedExec, IS_WIN } from '../java-execution/local.js';
import { toolAvailable } from '../java-execution/polyglot.js';
import { analyseJs, isNodeBuiltin } from './jsintel.js';
import { analyseC, cTools } from './cintel.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_VERSION = 4; // bump when the per-file result format changes
export const DEFAULT_EXCLUDES = ['node_modules', '.git', 'dist', 'build', 'out', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv', 'env', '.cache', '.next', 'coverage', '.idea', '.vscode', '.gradle', '.pytest_cache', '.mypy_cache'];
const MAX_ANALYSE_BYTES = 400_000;
const LANG_EXT = [[/\.py$/i, 'python'], [/\.(m?js|cjs|jsx)$/i, 'js'], [/\.java$/i, 'java'], [/\.(c|h)$/i, 'c'], [/\.(cpp|cc|cxx|hpp|hh|hxx)$/i, 'cpp'], [/\.(ts|tsx|mts|cts)$/i, 'ts']];
export const langOfFile = (rel) => LANG_EXT.find(([re]) => re.test(rel))?.[1] ?? null;
const CONFIG = /(^|\/)(package(-lock)?\.json|requirements\.txt|pyproject\.toml|setup\.(py|cfg)|Pipfile|pom\.xml|build\.gradle(\.kts)?|settings\.gradle|CMakeLists\.txt|Makefile|makefile|\.gitignore|\.editorconfig|tsconfig\.json|\.eslintrc.*|\.prettierrc.*|Dockerfile|docker-compose\.ya?ml|\.env(\..*)?)$|\.(json|ya?ml|toml|ini|cfg|xml|properties)$/i;
const DOC = /\.(md|markdown|txt|rst|adoc)$/i;
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|bmp|mp3|wav|ogg|mp4|webm|ttf|otf|woff2?|pdf|csv)$/i;
const isTestPath = (rel) => /(^|\/)(tests?|__tests__|spec)\//i.test(rel) || /(^|\/)test_[^/]+\.py$|_test\.(py|c|cpp|go)$|\.(test|spec)\.m?[jt]sx?$|(^|\/)[^/]*Tests?\.java$/i.test(rel);
export function classify(rel) {
  const lang = langOfFile(rel);
  if (lang) return isTestPath(rel) ? 'test' : /\.(h|hpp|hh|hxx)$/i.test(rel) ? 'header' : 'source';
  if (CONFIG.test(rel)) return 'config';
  if (DOC.test(rel)) return 'doc';
  if (ASSET.test(rel)) return 'asset';
  return 'other';
}

// ---------- scanning ----------
async function scan(root, excludes) {
  const ex = new Set(excludes);
  const out = [];
  const walk = async (dir, rel) => {
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (ex.has(e.name) || e.name === '.byterush.json' || e.name === '.DS_Store') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (ex.has(r)) continue;
      if (e.isDirectory()) { out.push({ rel: r, dir: true }); await walk(path.join(dir, e.name), r); }
      else if (e.isFile()) { const st = await fs.stat(path.join(dir, e.name)).catch(() => null); if (st) out.push({ rel: r, size: st.size, mtimeMs: Math.round(st.mtimeMs) }); }
    }
  };
  await walk(root, '');
  return out;
}
const fingerprintOf = (list) => createHash('sha1').update(list.filter((f) => !f.dir).map((f) => `${f.rel}:${f.size}:${f.mtimeMs}`).sort().join('\n')).digest('hex').slice(0, 16);

// ---------- cache ----------
const memo = new Map(); // key -> { files: { rel: { size, mtimeMs, data } }, javaDiags, model, fingerprint, analyzedAt, excludes }
const locks = new Map();
const cacheFile = (key) => path.join(DATA_DIR, 'intel', `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.json`);
async function loadCache(key) {
  if (memo.has(key)) return memo.get(key);
  let c = null; let legacy = false; // legacy: analysed before by an older engine (re-analysed automatically)
  try { const j = JSON.parse(await fs.readFile(cacheFile(key), 'utf8')); if (j.key === key) { if (j.version === ENGINE_VERSION) c = j; else legacy = true; } } catch { /* none yet */ }
  c ??= { version: ENGINE_VERSION, key, files: {}, javaDiags: {}, model: null, fingerprint: '', analyzedAt: '', legacy };
  memo.set(key, c);
  return c;
}
async function saveCache(c) {
  try { await fs.mkdir(path.join(DATA_DIR, 'intel'), { recursive: true }); await fs.writeFile(cacheFile(c.key), JSON.stringify(c)); } catch { /* the cache is only a speed-up */ }
}
const withLock = (key, fn) => { const prev = locks.get(key) ?? Promise.resolve(); const next = prev.catch(() => {}).then(fn); locks.set(key, next); return next; };

// ---------- language runners ----------
const PY = IS_WIN ? 'python' : 'python3';
async function runPython(root, rels) {
  if (!rels.length) return { files: [], stdlib: [] };
  const r = await sandboxedExec(PY, [path.join(HERE, 'pyintel.py')], { cwd: root, timeoutMs: 60_000, stdin: JSON.stringify(rels), maxOut: 64 * 1024 * 1024 });
  if (r.spawnError || r.code !== 0) throw new Error(r.spawnError ? 'Python is not installed, so Python files could not be analysed.' : `The Python analyzer failed: ${(r.stderr || '').trim().split('\n').pop()}`);
  return JSON.parse(r.stdout);
}
let javaIntelDir = null;
async function javaIntel() {
  if (!javaIntelDir) javaIntelDir = (async () => {
    const src = path.join(HERE, 'JavaIntel.java');
    // One folder per analyser source and Java version: a class built by a newer Java does not load in an older one.
    const [java, javac] = await Promise.all(['java', 'javac'].map((c) => sandboxedExec(c, ['-version'], { cwd: os.tmpdir(), timeoutMs: 20_000, stdin: '' })));
    const key = createHash('sha256').update(await fs.readFile(src)).update(`${java.stdout}${java.stderr}${javac.stdout}${javac.stderr}`).digest('hex').slice(0, 16);
    const out = path.join(os.tmpdir(), `byterush-javaintel-${key}`);
    try { if ((await fs.stat(path.join(out, 'JavaIntel.class'))).size) return out; } catch { /* build it */ }
    await fs.mkdir(out, { recursive: true });
    const r = await sandboxedExec('javac', ['-J-Xmx256m', '-nowarn', '-d', out, src], { cwd: out, timeoutMs: 90_000, stdin: '' });
    if (r.spawnError) throw new Error('Java (javac) is not installed, so Java files could not be analysed.');
    if (r.code !== 0) throw new Error(`The Java analyzer could not be prepared: ${(r.stderr || '').slice(0, 200)}`);
    return out;
  })().catch((e) => { javaIntelDir = null; throw e; });
  return javaIntelDir;
}
async function runJava(root, rels) {
  if (!rels.length) return [];
  const dir = await javaIntel();
  const r = await sandboxedExec('java', ['-Xmx384m', '-XX:+UseSerialGC', '-cp', dir, 'JavaIntel', root, ...rels], { cwd: root, timeoutMs: 90_000, stdin: '', maxOut: 64 * 1024 * 1024 });
  if (r.spawnError || r.code !== 0) throw new Error(`The Java analyzer failed: ${(r.stderr || r.spawnError || '').trim().split('\n')[0]}`);
  return JSON.parse(r.stdout).files;
}
// javac's real errors and lint warnings for the whole project (types across files need all of them together).
async function javacDiags(root, rels) {
  if (!rels.length) return {};
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'byterush-javac-'));
  try {
    const r = await sandboxedExec('javac', ['-J-Xmx384m', '-Xlint:all', '-Xlint:-serial', '-Xlint:-processing', '-proc:none', '-encoding', 'UTF-8', '-Xmaxerrs', '200', '-Xmaxwarns', '200', '-d', out, ...rels], { cwd: root, timeoutMs: 90_000, stdin: '', maxOut: 2 * 1024 * 1024 });
    const res = {};
    for (const m of (r.stderr || '').matchAll(/^(.+?\.java):(\d+): (error|warning): (.+)$/gm)) {
      const rel = path.relative(root, path.resolve(root, m[1])).split(path.sep).join('/');
      const lint = /^\[(\w[\w-]*)\]\s*/.exec(m[4]);
      (res[rel] ??= []).push({ line: Number(m[2]), severity: m[3] === 'error' ? 'critical' : 'medium', rule: m[3] === 'error' ? 'compile-error' : 'compiler-warning', source: 'compiler',
        message: `${m[3] === 'error' ? 'Compile error' : `Compiler warning${lint ? ` (${lint[1]})` : ''}`}: ${m[4].replace(/^\[\w[\w-]*\]\s*/, '')}` });
    }
    return res;
  } finally { await fs.rm(out, { recursive: true, force: true }).catch(() => {}); }
}

// ---------- the project model ----------
const symId = (file, s) => `${file}#${s.qual}#${s.line}`;
const CALLABLE = new Set(['function', 'method', 'constructor', 'destructor']);
const TYPEISH = new Set(['class', 'interface', 'enum', 'record', 'struct', 'union']);
const RULES = {
  syntax: ['Syntax error', 'The file cannot be read by the language, so nothing in it can run (and other files importing it fail too).', 'Fix the code at this line; the message says what the parser expected.'],
  'compile-error': ['Compile error', 'The compiler refuses this code, so the program cannot be built or run.', 'Read the compiler message and fix the line it points at.'],
  'compiler-warning': ['Compiler warning', 'Compilers warn about code that is legal but often a mistake.', 'Check the line; change it if the warning describes a real problem.'],
  undefined: ['Undefined name', 'Using a name that does not exist crashes the program when that line runs.', 'Define it, import it, or fix the spelling.'],
  'unused-import': ['Unused import', 'Unused imports make a file harder to read and can slow down start-up.', 'Remove the import if you do not need it.'],
  'unused-variable': ['Unused variable', 'A value that is never used is often a sign of a bug (the wrong variable used elsewhere) or leftover code.', 'Use it or remove it.'],
  'unused-function': ['Possibly unused code', 'Nothing in the project calls or mentions it. Dead code makes a project harder to understand.', 'Remove it if it is really unused, or call it where it was meant to be used.'],
  unreachable: ['Unreachable code', 'These lines can never run, which usually means a return or break is in the wrong place.', 'Move the return/break, or delete the lines after it.'],
  security: ['Potential security risk', 'This pattern is a common source of security bugs when any input reaches it.', 'Use the safer alternative mentioned, and never pass untrusted input to it.'],
  circular: ['Circular dependency', 'Files that import each other in a loop are hard to change and can break at start-up (half-initialised modules).', 'Move the shared part into a third file that both import.'],
  'missing-module': ['Missing module', 'This import points at a file that is not in the project, so it fails when the program starts.', 'Create the file, fix the path, or remove the import.'],
  'missing-package': ['Package not declared', 'The package is used but not listed in the project\'s dependency file, so a fresh install would not have it.', 'Add it to the dependency file (package.json / requirements.txt) or remove the import.'],
  duplicate: ['Duplicate code', 'The same logic in two places has to be fixed twice when it has a bug.', 'Keep one copy and call it from both places.'],
  complexity: ['Complex function', 'Many branches make a function hard to test and easy to break.', 'Split it into smaller functions, each doing one thing.'],
};

function resolveImports(files, byPath, stdlib, pkgDeps, reqDeps) {
  const edges = new Map(); const externals = new Map(); const issues = [];
  const javaClass = new Map(); const javaPkg = new Map();
  for (const f of files) if (f.lang === 'java') {
    for (const s of f.symbols) if (TYPEISH.has(s.kind) && !s.qual.includes('.')) javaClass.set(f.package ? `${f.package}.${s.name}` : s.name, f.path);
    (javaPkg.get(f.package ?? '') ?? javaPkg.set(f.package ?? '', []).get(f.package ?? '')).push(f.path);
  }
  const addEdge = (from, to, kind, line, names = []) => {
    if (from === to) return;
    const k = `${from}→${to}`;
    const e = edges.get(k) ?? { from, to, kind, lines: [], names: [] };
    if (!e.lines.includes(line)) e.lines.push(line);
    for (const n of names) if (n && !e.names.includes(n)) e.names.push(n);
    edges.set(k, e);
  };
  const addExternal = (name, kind, file) => { const x = externals.get(name) ?? { name, kind, files: [] }; if (!x.files.includes(file)) x.files.push(file); externals.set(name, x); };
  const exists = (p) => byPath.has(p);
  for (const f of files) {
    const dir = path.posix.dirname(f.path) === '.' ? '' : path.posix.dirname(f.path);
    for (const imp of f.imports) {
      let target = null; let kind = 'external';
      if (f.lang === 'js') {
        const m = imp.module;
        if (m.startsWith('.') || m.startsWith('/')) {
          const base = path.posix.normalize(path.posix.join(m.startsWith('/') ? '' : dir, m)).replace(/^\.\//, '');
          target = [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.jsx`, `${base}/index.js`, `${base}/index.mjs`].find(exists) ?? null;
          kind = target ? 'local' : 'missing';
        } else if (isNodeBuiltin(m)) kind = 'std';
        else { const pkg = m.startsWith('@') ? m.split('/').slice(0, 2).join('/') : m.split('/')[0]; imp.package = pkg; if (pkgDeps && !pkgDeps.has(pkg)) imp.undeclared = true; }
      } else if (f.lang === 'python') {
        const mod = imp.module; const lvl = imp.level || 0;
        const tryMod = (baseDir, m) => { const p = (baseDir ? `${baseDir}/` : '') + m.split('.').join('/'); return [`${p}.py`, `${p}/__init__.py`].find(exists) ?? null; };
        if (lvl > 0) {
          let b = dir; for (let i = 1; i < lvl; i++) b = path.posix.dirname(b) === '.' ? '' : path.posix.dirname(b);
          target = mod ? tryMod(b, mod) : null;
          if (!mod) { // from . import a, b: each name may be a module file
            for (const n of imp.names) { const t = tryMod(b, n); if (t) { addEdge(f.path, t, 'import', imp.line, [n]); (imp.sub ??= {})[n] = t; } }
            target = tryMod(b, '__init__') ?? (imp.names.some((n) => tryMod(b, n)) ? 'MULTI' : null);
          }
          kind = target ? 'local' : 'missing';
        } else {
          target = tryMod('', mod) ?? (dir ? tryMod(dir, mod) : null);
          if (!target && imp.names?.length) { // from pkg import submodule
            for (const n of imp.names) { const t = tryMod('', `${mod}.${n}`) ?? (dir ? tryMod(dir, `${mod}.${n}`) : null); if (t) { addEdge(f.path, t, 'import', imp.line, [n]); target = 'MULTI'; (imp.sub ??= {})[n] = t; } }
          }
          const top = mod.split('.')[0];
          // A dotted import whose first part is a project package (a folder or file here) but whose rest is missing.
          const localTop = [`${top}.py`, `${top}/__init__.py`].some(exists) || files.some((x) => x.path.startsWith(`${top}/`)) || (dir && files.some((x) => x.path.startsWith(`${dir}/${top}/`)));
          kind = target ? 'local' : localTop && !stdlib.has(top) ? 'missing' : stdlib.has(top) ? 'std' : 'external';
          if (kind === 'external') { imp.package = top; if (reqDeps && !reqDeps.has(top.toLowerCase().replace(/_/g, '-'))) imp.undeclared = true; }
        }
        if (target === 'MULTI') target = null;
      } else if (f.lang === 'java') {
        const m = imp.module.replace(/^static\s+/, '');
        if (m.endsWith('.*')) { const pk = javaPkg.get(m.slice(0, -2)); if (pk) { pk.forEach((t) => addEdge(f.path, t, 'import', imp.line, ['*'])); kind = 'local'; } }
        else {
          let probe = m; while (probe && !javaClass.has(probe)) probe = probe.includes('.') ? probe.slice(0, probe.lastIndexOf('.')) : '';
          if (probe) { target = javaClass.get(probe); kind = 'local'; }
        }
        if (kind !== 'local') kind = /^(java|javax|jdk|sun|com\.sun|org\.w3c|org\.xml|org\.ietf)\./.test(m) ? 'std' : 'missing';
        imp.package = m.split('.').slice(0, 2).join('.');
      } else if (f.lang === 'c' || f.lang === 'cpp') {
        const m = imp.module;
        const cands = [path.posix.normalize(path.posix.join(dir, m)), path.posix.normalize(m)];
        target = cands.find(exists) ?? null;
        if (!target) { const ends = files.filter((x) => x.path.endsWith(`/${m}`)); if (ends.length === 1) target = ends[0].path; }
        kind = target ? 'local' : imp.system ? 'std' : 'missing';
      }
      imp.kind = kind; if (target) imp.resolved = target;
      if (target) addEdge(f.path, target, f.lang === 'c' || f.lang === 'cpp' ? 'include' : 'import', imp.line, imp.names ?? []);
      else if (kind === 'std' || kind === 'external') addExternal(imp.package ?? imp.module, kind, f.path);
      if (kind === 'missing') issues.push({ rule: 'missing-module', severity: f.lang === 'java' ? 'medium' : 'high', file: f.path, line: imp.line, confidence: 'confirmed', source: 'analysis',
        message: f.lang === 'java' ? `"${imp.module}" is not part of the project or the Java standard library, so it needs a library ByteRush cannot see.` : `"${imp.module}" cannot be found in the project.` });
      if (imp.undeclared) issues.push({ rule: 'missing-package', severity: 'medium', file: f.path, line: imp.line, confidence: 'likely', source: 'analysis',
        message: `"${imp.package}" is imported but not listed in ${f.lang === 'js' ? 'package.json' : 'requirements.txt'}.` });
    }
    // Java: classes of the same package need no import; using one is still a dependency.
    if (f.lang === 'java') {
      const used = new Set([...(f.raw.types ?? []).map((t) => t[0]), ...(f.raw.news ?? []).map((n) => n.name), ...(f.raw.refs ?? []).map((r) => r[0])]);
      for (const other of javaPkg.get(f.package ?? '') ?? []) {
        if (other === f.path) continue;
        const o = byPath.get(other);
        const names = o.symbols.filter((s) => TYPEISH.has(s.kind) && !s.qual.includes('.')).map((s) => s.name).filter((n) => used.has(n));
        if (names.length) { const ln = (f.raw.refs ?? []).find((r) => names.includes(r[0]))?.[1] ?? 1; addEdge(f.path, other, 'uses', ln, names); }
      }
    }
  }
  return { edges: [...edges.values()], externals: [...externals.values()].sort((a, b) => b.files.length - a.files.length), issues };
}

function buildCalls(files, byPath) {
  const callEdges = []; const byName = new Map();
  for (const f of files) for (const s of f.symbols) if (CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) {
    const list = byName.get(s.name) ?? []; list.push({ f, s }); byName.set(s.name, list);
  }
  const javaTypes = (f) => { const m = new Map(); for (const s of f.symbols) if ((s.kind === 'local' || s.kind === 'field') && s.type) m.set(s.name, s.type.replace(/<.*/, '')); return m; };
  for (const f of files) {
    const imports = new Map(); // local name -> { file, name }
    for (const imp of f.imports) {
      if (imp.resolved) for (const b of imp.bound ?? []) imports.set(b, { file: imp.resolved, name: (imp.aliases && Object.hasOwn(imp.aliases, b) ? imp.aliases[b] : null) ?? b, module: !imp.names?.length || imp.names.includes('default') || imp.names.includes('*') });
      // Python: from pkg import submodule -> the name stands for that module file
      for (const [n, file] of Object.entries(imp.sub ?? {})) { const local = Object.entries(imp.aliases ?? {}).find(([, v]) => v === n)?.[0] ?? n; imports.set(local, { file, name: local, module: true }); }
    }
    const ownByName = new Map(); for (const s of f.symbols) if (CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) (ownByName.get(s.name) ?? ownByName.set(s.name, []).get(s.name)).push(s);
    const types = f.lang === 'java' || f.lang === 'cpp' ? javaTypes(f) : null;
    const fromId = (qual) => { const s = qual && f.symbols.find((x) => x.qual === qual && CALLABLE.has(x.kind)); return s ? symId(f.path, s) : `file:${f.path}`; };
    const pick = (list, cls) => (cls ? list.find((x) => x.s.parent === cls || x.s.qual.startsWith(`${cls}.`) || x.s.qual.startsWith(`${cls}::`)) : null) ?? (list.length === 1 ? list[0] : null);
    const push = (c, target, confidence, kind = 'call') => callEdges.push({ from: fromId(c.from), to: symId(target.f.path, target.s), file: f.path, line: c.line, kind, confidence });
    for (const c of [...(f.raw.calls ?? []), ...(f.raw.news ?? []).map((n) => ({ ...n, isNew: true }))]) {
      const kind = c.isNew ? 'creates' : 'call';
      // 1. a name imported from another project file
      const viaImport = imports.get(c.recv && imports.get(c.recv)?.module ? c.recv : c.name);
      if (viaImport) {
        const tf = byPath.get(viaImport.file);
        const want = c.recv && imports.get(c.recv)?.module ? c.name : (viaImport.name === 'default' ? null : viaImport.name);
        const cand = tf?.symbols.filter((s) => (CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) && (want ? s.name === want && (s.scope === 'global' || TYPEISH.has(s.kind)) : tf.exports?.includes('default') && s.scope === 'global'));
        if (cand?.length) { push(c, { f: tf, s: cand[0] }, 'confirmed', kind); continue; }
      }
      // 2. the same file (methods: the same class when called on self/this or with no receiver)
      const own = ownByName.get(c.name);
      if (own?.length) {
        const cls = (c.from ?? '').includes('::') ? c.from.split('::')[0] : (c.from ?? '').split('.').slice(0, -1).join('.');
        const recvSelf = !c.recv || c.recv === 'self' || c.recv === 'this' || c.recv === 'super';
        const s = recvSelf ? (own.find((x) => x.parent === cls || TYPEISH.has(x.kind) || x.scope === 'global' || x.scope === 'file') ?? null) : null;
        if (s) { push(c, { f, s }, c.inferred ? 'inferred' : 'confirmed', kind); continue; }
      }
      const all = byName.get(c.name);
      if (!all?.length) continue;
      // 3. Java / C++: the receiver's declared type is a project class
      if (types && c.recv) {
        const t = types.get(c.recv) ?? (/^[A-Z]/.test(c.recv) ? c.recv : null);
        const hit = t && all.find((x) => x.s.parent === t || x.s.parent?.endsWith(`.${t}`));
        if (hit) { push(c, hit, c.inferred ? 'inferred' : 'confirmed', kind); continue; }
      }
      // 4. C: one global namespace, so a unique function definition is the one being called
      if ((f.lang === 'c' || f.lang === 'cpp') && !c.recv) {
        const defs = all.filter((x) => (x.f.lang === 'c' || x.f.lang === 'cpp') && x.s.kind === 'function' && x.s.definition && x.s.scope !== 'file');
        if (defs.length === 1) { push(c, defs[0], c.inferred ? 'inferred' : 'confirmed', kind); continue; }
      }
      // 5. otherwise only a unique name in a file this one depends on, marked inferred
      const p = pick(all.filter((x) => x.f !== f && x.f.lang === f.lang), null);
      if (p && (c.isNew ? TYPEISH.has(p.s.kind) : CALLABLE.has(p.s.kind))) push(c, p, 'inferred', kind);
    }
  }
  return callEdges;
}

function tarjan(nodes, adj) {
  let i = 0; const idx = new Map(); const low = new Map(); const on = new Set(); const st = []; const out = [];
  const strong = (v) => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) { const comp = []; let w; do { w = st.pop(); on.delete(w); comp.push(w); } while (w !== v); out.push(comp); }
  };
  for (const v of nodes) if (!idx.has(v)) strong(v);
  return out;
}

function purposeOf(f, dependents) {
  if (f.doc) return { text: f.doc, from: 'comment' };
  const fns = f.symbols.filter((s) => CALLABLE.has(s.kind) && s.scope !== 'local');
  const types = f.symbols.filter((s) => TYPEISH.has(s.kind) && !s.qual.includes('.') && !s.qual.includes('::'));
  const bits = [];
  if (f.kind === 'test') bits.push('Tests');
  if (f.entry) bits.push('Starts the program (entry point)');
  if (types.length) bits.push(`Defines ${types.slice(0, 3).map((t) => `${t.kind} ${t.name}`).join(', ')}${types.length > 3 ? ` and ${types.length - 3} more` : ''}`);
  else if (fns.length) bits.push(`${fns.length} function${fns.length === 1 ? '' : 's'}${fns.length <= 3 ? `: ${fns.map((x) => x.name).join(', ')}` : ''}`);
  if (dependents) bits.push(`used by ${dependents} file${dependents === 1 ? '' : 's'}`);
  if (f.kind === 'header') bits.unshift('Header (declarations shared with other files)');
  return { text: bits.join('; ') || (f.kind === 'config' ? 'Project configuration' : f.kind === 'doc' ? 'Documentation' : 'No code structure found'), from: 'structure' };
}

function buildModel(meta, entries, stdlib, javaDiags, capabilities, main, pkgDeps, reqDeps) {
  const byPath = new Map();
  const files = [];
  for (const e of entries) {
    if (e.dir) continue;
    const kind = classify(e.rel);
    const lang = langOfFile(e.rel);
    const d = e.data;
    const f = { path: e.rel, lang: lang ?? '', kind, size: e.size, lines: d?.lines ?? 0, entry: Boolean(d?.entry) || e.rel === main, isMain: e.rel === main, doc: d?.doc ?? '', package: d?.package,
      imports: (d?.imports ?? []).map((i) => ({ ...i })), exports: d?.exports ?? [], symbols: (d?.symbols ?? []).map((s) => ({ ...s })), diags: [...(d?.diags ?? []), ...(javaDiags[e.rel] ?? [])],
      parseError: d?.parseError ?? null, structure: d?.structure ?? (d ? 'full' : lang === 'ts' ? 'unsupported' : lang ? 'unavailable' : 'none'), note: d?.note ?? '', compiler: d?.compiler,
      raw: { calls: d?.calls ?? [], news: d?.news ?? [], refs: d?.refs ?? [], types: d?.types ?? [] } };
    for (const s of f.symbols) s.id = symId(f.path, s);
    files.push(f); byPath.set(f.path, f);
  }
  const { edges, externals, issues: importIssues } = resolveImports(files.filter((f) => f.lang && f.structure !== 'unsupported'), byPath, stdlib, pkgDeps, reqDeps);
  const calls = buildCalls(files.filter((f) => f.symbols.length || f.raw.calls.length), byPath);
  const incoming = new Map(); for (const c of calls) (incoming.get(c.to) ?? incoming.set(c.to, []).get(c.to)).push(c);
  // Where each project name appears (for Find references): only names that a project file defines.
  const projectNames = new Set(); for (const f of files) for (const s of f.symbols) if (s.kind !== 'local') projectNames.add(s.name);
  const refIndex = Object.create(null); // keyed by names from the code: "constructor" or "toString" must not find Object's own
  for (const f of files) for (const [name, line] of f.raw.refs) if (projectNames.has(name)) { const a = (refIndex[name] ??= []); if (a.length < 300 && !a.some((x) => x[0] === f.path && x[1] === line)) a.push([f.path, line]); }
  for (const f of files) for (const c of f.raw.calls) if (projectNames.has(c.name)) { const a = (refIndex[c.name] ??= []); if (a.length < 300 && !a.some((x) => x[0] === f.path && x[1] === c.line)) a.push([f.path, c.line]); }

  const issues = [...importIssues];
  const add = (x) => issues.push(x);
  // Per-file findings from the parsers and compilers.
  for (const f of files) {
    const compilerLines = new Set(f.diags.filter((d) => d.source === 'compiler' && d.severity === 'critical').map((d) => d.line));
    for (const d of f.diags) {
      if (d.rule === 'unreachable' && compilerLines.has(d.line) && f.lang === 'java') continue; // javac reports it too
      add({ rule: d.rule, severity: d.severity, file: f.path, line: d.line, message: d.message, source: d.source, confidence: d.source === 'compiler' || d.rule === 'syntax' ? 'confirmed' : d.rule === 'security' ? 'possible' : 'likely', name: d.name });
    }
  }
  // Undefined names that another project file defines: point at it.
  for (const x of issues) if (x.rule === 'undefined' && x.name) {
    const def = files.find((f) => f.path !== x.file && f.symbols.some((s) => s.name === x.name && s.scope !== 'local'));
    if (def) x.hint = `"${x.name}" is defined in ${def.path}: import it from there.`;
  }
  // Unused code: no calls, no instances, no mentions anywhere it could be seen.
  for (const f of files) for (const s of f.symbols) {
    if (!(CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) || s.scope === 'local') continue;
    if (incoming.get(s.id)?.some((c) => c.from !== s.id)) continue; // calls from elsewhere (a function calling only itself is still unused)
    const outside = (refIndex[s.name] ?? []).filter(([p, l]) => p !== f.path || l < s.line || l > (s.endLine ?? s.line));
    if (outside.length) continue;
    const special = s.name === 'main' || /^__\w+__$/.test(s.name) || s.kind === 'constructor' || s.kind === 'destructor' || s.override || f.kind === 'test' || /^test/i.test(s.name)
      || (s.decorators ?? []).length || s.name === 'constructor' || s.virtual || (f.lang === 'java' && s.kind === 'method' && /\b(toString|equals|hashCode|compareTo|run|call|get\w*|set\w*)\b/.test(s.name) && s.modifiers?.includes('public'));
    if (special) continue;
    if (f.lang === 'c' || f.lang === 'cpp') { if (!s.definition) continue; if (f.diags.some((d) => d.rule === 'unused-function' && d.line === s.line)) continue; }
    const exported = f.exports?.includes(s.name) || (f.lang === 'java' && s.modifiers?.includes('public')) || ((f.lang === 'c' || f.lang === 'cpp') && s.scope === 'global' && f.kind === 'header');
    add({ rule: 'unused-function', severity: exported ? 'info' : 'low', file: f.path, line: s.line, name: s.name, source: 'analysis', confidence: exported ? 'possible' : 'likely',
      message: `${s.kind[0].toUpperCase()}${s.kind.slice(1)} "${s.qual}" is never called or mentioned anywhere in the project${exported ? ' (it is public/exported, so code outside the project could still use it)' : ''}.` });
  }
  // Java locals that are declared and never read in their method.
  for (const f of files.filter((x) => x.lang === 'java')) for (const s of f.symbols.filter((x) => x.kind === 'local')) {
    const m = f.symbols.find((x) => x.qual === s.parent && CALLABLE.has(x.kind));
    if (!m || s.name === '_') continue;
    if (!f.raw.refs.some(([n, l]) => n === s.name && l >= s.line && l <= (m.endLine ?? l))) add({ rule: 'unused-variable', severity: 'low', file: f.path, line: s.line, name: s.name, source: 'analysis', confidence: 'likely', message: `Local variable "${s.name}" in ${m.qual}() is declared but never used.` });
  }
  // Circular imports.
  const adj = new Map(); for (const e of edges) if (e.kind !== 'uses') (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push(e.to);
  const cycles = tarjan(files.map((f) => f.path), adj).filter((c) => c.length > 1).map((c) => c.reverse());
  for (const c of cycles) {
    const e = edges.find((x) => x.from === c[0] && c.includes(x.to));
    add({ rule: 'circular', severity: 'medium', file: c[0], line: e?.lines[0] ?? 1, source: 'analysis', confidence: 'confirmed', files: c, message: `These files import each other in a loop: ${[...c, c[0]].join(' → ')}.` });
  }
  // Recursion (direct, or a cycle in the call graph).
  const cadj = new Map(); for (const c of calls) if (c.kind === 'call' && !c.from.startsWith('file:')) (cadj.get(c.from) ?? cadj.set(c.from, []).get(c.from)).push(c.to);
  const symById = new Map(); for (const f of files) for (const s of f.symbols) symById.set(s.id, s);
  for (const [from, tos] of cadj) if (tos.includes(from) && symById.get(from)) symById.get(from).recursive = 'direct';
  for (const comp of tarjan([...cadj.keys()], cadj)) if (comp.length > 1) for (const id of comp) if (symById.get(id) && !symById.get(id).recursive) symById.get(id).recursive = 'mutual';
  // Duplicate function bodies.
  const byHash = new Map(); for (const f of files) for (const s of f.symbols) if (s.hash) (byHash.get(s.hash) ?? byHash.set(s.hash, []).get(s.hash)).push({ f, s });
  for (const group of byHash.values()) if (group.length > 1) {
    const [a, ...rest] = group;
    for (const b of rest) add({ rule: 'duplicate', severity: 'low', file: b.f.path, line: b.s.line, name: b.s.name, source: 'analysis', confidence: 'likely', related: { file: a.f.path, line: a.s.line },
      message: `"${b.s.qual}" has the same body as "${a.s.qual}" in ${a.f.path}:${a.s.line} (names aside).` });
  }
  // Complexity.
  for (const f of files) for (const s of f.symbols) if (s.complexity > 10) add({ rule: 'complexity', severity: s.complexity > 15 ? 'medium' : 'low', file: f.path, line: s.line, name: s.name, source: 'analysis', confidence: 'confirmed',
    message: `"${s.qual}" has ${s.complexity} paths through it (cyclomatic complexity; 10 or less is easy to follow).` });

  const ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  let n = 0;
  for (const x of issues) { const r = RULES[x.rule] ?? ['Finding', '', '']; x.id = `i${n++}`; x.title = r[0]; x.why = r[1]; x.fix = x.hint ?? r[2]; }
  issues.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);

  const dependents = new Map(); for (const e of edges) dependents.set(e.to, (dependents.get(e.to) ?? 0) + 1);
  for (const f of files) {
    f.purpose = purposeOf(f, dependents.get(f.path) ?? 0);
    f.counts = { functions: f.symbols.filter((s) => CALLABLE.has(s.kind)).length, classes: f.symbols.filter((s) => TYPEISH.has(s.kind)).length, imports: f.imports.length,
      variables: f.symbols.filter((s) => ['variable', 'constant', 'field'].includes(s.kind)).length, issues: issues.filter((x) => x.file === f.path).length };
    delete f.raw; delete f.diags;
  }
  const symbolsTotal = files.reduce((a, f) => a + f.symbols.length, 0);
  return { ...meta, files, folders: entries.filter((e) => e.dir).map((e) => e.rel), edges, calls, externals, issues, refIndex, capabilities,
    stats: { files: files.length, sourceFiles: files.filter((f) => f.lang).length, symbols: symbolsTotal, dependencies: edges.length, calls: calls.length, externals: externals.length, issues: issues.length,
      bySeverity: Object.fromEntries(Object.keys(ORDER).map((k) => [k, issues.filter((x) => x.severity === k).length])) } };
}

async function readDeps(root) {
  let pkg = null; let req = null;
  try { const j = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')); pkg = new Set(Object.keys({ ...j.dependencies, ...j.devDependencies, ...j.peerDependencies, ...j.optionalDependencies })); } catch { /* none */ }
  try { req = new Set((await fs.readFile(path.join(root, 'requirements.txt'), 'utf8')).split('\n').map((l) => l.trim().split(/[=<>!~\[;\s]/)[0].toLowerCase().replace(/_/g, '-')).filter(Boolean)); } catch { /* none */ }
  return { pkg, req };
}
async function mainOf(root) { try { return JSON.parse(await fs.readFile(path.join(root, '.byterush.json'), 'utf8')).main ?? ''; } catch { return ''; } }

// ---------- public API ----------
export async function intelStatus(lang, name, excludes = DEFAULT_EXCLUDES) {
  const root = projectDir(lang, name);
  if (!existsSync(root)) throw Object.assign(new Error('That project no longer exists.'), { status: 404, expose: true });
  const key = `${lang}:${name}`;
  const c = await loadCache(key);
  const list = await scan(root, excludes);
  const fp = fingerprintOf(list);
  const changed = [];
  if (c.model) {
    const now = new Map(list.filter((f) => !f.dir).map((f) => [f.rel, f]));
    for (const [rel, f] of now) { const old = c.files[rel]; if (!old) changed.push({ path: rel, change: 'added' }); else if (old.size !== f.size || old.mtimeMs !== f.mtimeMs) changed.push({ path: rel, change: 'modified' }); }
    for (const rel of Object.keys(c.files)) if (!now.has(rel)) changed.push({ path: rel, change: 'deleted' });
  }
  return { analysed: Boolean(c.model) || Boolean(c.legacy), upToDate: Boolean(c.model) && c.fingerprint === fp && JSON.stringify(c.excludes ?? DEFAULT_EXCLUDES) === JSON.stringify(excludes), analyzedAt: c.analyzedAt, changed: changed.slice(0, 100), files: list.filter((f) => !f.dir).length };
}

export function intelAnalyse(lang, name, { excludes = DEFAULT_EXCLUDES, force = false } = {}) {
  const key = `${lang}:${name}`;
  return withLock(key, async () => {
    const started = Date.now();
    const root = projectDir(lang, name);
    if (!existsSync(root)) throw Object.assign(new Error('That project no longer exists.'), { status: 404, expose: true });
    const c = await loadCache(key);
    if (JSON.stringify(c.excludes ?? DEFAULT_EXCLUDES) !== JSON.stringify(excludes)) force = true;
    const list = await scan(root, excludes);
    const fp = fingerprintOf(list);
    if (!force && c.model && c.fingerprint === fp) return { ...c.model, cached: true, tookMs: Date.now() - started };
    const groups = { python: [], js: [], java: [], c: [] };
    const fresh = {};
    const allC = list.filter((f) => !f.dir && (langOfFile(f.rel) === 'c' || langOfFile(f.rel) === 'cpp')).map((f) => f.rel);
    for (const f of list) {
      if (f.dir) continue;
      const lg = langOfFile(f.rel);
      const old = c.files[f.rel];
      if (!force && old && old.size === f.size && old.mtimeMs === f.mtimeMs) { fresh[f.rel] = old; continue; }
      fresh[f.rel] = { size: f.size, mtimeMs: f.mtimeMs, data: null };
      if (!lg || lg === 'ts') continue;
      if (f.size > MAX_ANALYSE_BYTES) { fresh[f.rel].data = { lines: 0, imports: [], symbols: [], calls: [], refs: [], diags: [], structure: 'too-large', note: 'Skipped: larger than 400 KB.' }; continue; }
      groups[lg === 'cpp' ? 'c' : lg].push(f.rel);
    }
    const capabilities = { ...(c.capabilities ?? {}) };
    const problems = [];
    const changedFiles = Object.values(groups).flat();
    // Python
    let stdlib = new Set(c.stdlib ?? []);
    if (groups.python.length) {
      try { const r = await runPython(root, groups.python); stdlib = new Set(r.stdlib); c.stdlib = r.stdlib; for (const x of r.files) if (fresh[x.path]) fresh[x.path].data = x.error ? { lines: 0, imports: [], symbols: [], calls: [], refs: [], diags: [], structure: 'failed', note: x.error } : x;
        capabilities.python = { level: 'full', tool: 'Python ast + symtable' }; }
      catch (e) { capabilities.python = { level: 'none', tool: 'Python', note: e.message }; problems.push(e.message); }
    }
    // JavaScript (in-process: acorn only reads the text)
    if (groups.js.length) {
      for (const rel of groups.js) {
        try { fresh[rel].data = analyseJs(rel, await fs.readFile(path.join(root, rel), 'utf8')); } catch (e) { fresh[rel].data = { lines: 0, imports: [], symbols: [], calls: [], refs: [], diags: [], structure: 'failed', note: String(e.message).slice(0, 200) }; }
      }
      capabilities.js = { level: 'full', tool: 'acorn parser + scope analysis' };
    }
    // Java
    if (groups.java.length) {
      try {
        for (const x of await runJava(root, groups.java)) if (fresh[x.path]) fresh[x.path].data = x;
        c.javaDiags = await javacDiags(root, list.filter((f) => !f.dir && langOfFile(f.rel) === 'java').map((f) => f.rel));
        capabilities.java = { level: 'full', tool: 'javac tree API + javac -Xlint' };
      } catch (e) { capabilities.java = { level: 'none', tool: 'Java', note: e.message }; problems.push(e.message); }
    }
    // C / C++
    if (groups.c.length) {
      try {
        for (const x of await analyseC(root, groups.c, allC)) if (fresh[x.path]) fresh[x.path].data = x;
        const t = cTools();
        capabilities.c = t.clang || t.clangxx ? { level: 'full', tool: 'clang AST + compiler warnings', note: 'C++ calls inside statements that use the standard library are recovered from tokens and marked inferred.' }
          : t.gcc || t.gxx ? { level: 'limited', tool: 'gcc warnings + #include graph', note: 'clang is not installed, so functions and calls cannot be listed for C/C++. Install clang (LLVM) for full analysis.' }
            : { level: 'none', tool: 'C compiler', note: 'No C/C++ compiler found.' };
      } catch (e) { capabilities.c = { level: 'none', tool: 'C/C++', note: e.message }; problems.push(e.message); }
    }
    if (list.some((f) => langOfFile(f.rel) === 'ts')) capabilities.ts = { level: 'none', tool: 'TypeScript', note: 'TypeScript files are listed, but ByteRush does not run or analyse TypeScript.' };
    const { pkg, req } = await readDeps(root);
    const main = await mainOf(root);
    const entries = list.map((f) => (f.dir ? f : { ...f, data: fresh[f.rel]?.data ?? null }));
    const model = buildModel({ project: name, lang, excludes }, entries, stdlib, c.javaDiags ?? {}, capabilities, main, pkg, req);
    c.files = fresh; c.fingerprint = fp; c.analyzedAt = new Date().toISOString(); c.capabilities = capabilities; c.excludes = excludes;
    model.analyzedAt = c.analyzedAt; model.fingerprint = fp; model.problems = problems;
    c.model = model;
    await saveCache(c);
    return { ...model, cached: false, reparsed: changedFiles.length, tookMs: Date.now() - started };
  });
}
export const intelCached = async (lang, name) => (await loadCache(`${lang}:${name}`)).model;
export const intelTools = () => ({ python: toolAvailable('python'), clang: cTools().clang || cTools().clangxx });
