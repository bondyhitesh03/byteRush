// Project Intelligence: C and C++ analyzer.
//  - Structure (functions, classes, calls) comes from clang's own syntax tree (-ast-dump=json). To keep that tree to the
//    project's code, clang reads a copy of the files with the system #include <...> lines blanked (line numbers kept).
//  - Problems come from a normal compile of the real files: clang/gcc -fsyntax-only -Wall -Wextra.
//  - Without clang (common on Windows), only the compiler warnings and the #include graph are available, and the
//    engine says so instead of guessing.
// Nothing is executed: -fsyntax-only produces no program.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sandboxedExec } from '../java-execution/local.js';

let tools;
export function cTools() {
  if (tools) return tools;
  const has = (cmd) => { try { const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', timeout: 8000 }); return r.status === 0 && !/xcode-select|install/i.test(r.stderr || ''); } catch { return false; } };
  tools = { clang: has('clang'), clangxx: has('clang++'), gcc: has('gcc'), gxx: has('g++') };
  return tools;
}
export const isCpp = (p) => /\.(cpp|cc|cxx|hpp|hh|hxx)$/i.test(p);
const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*([<"])([^>"]+)[>"]/;

export function includesOf(src) {
  const out = [];
  src.split('\n').forEach((l, i) => { const m = INCLUDE.exec(l); if (m) out.push({ module: m[2], system: m[1] === '<', line: i + 1 }); });
  return out;
}

const RISKY_C = { gets: ['critical', 'gets() cannot limit how much it reads: it always risks a buffer overflow. Use fgets().'],
  strcpy: ['medium', 'strcpy() does not check the destination size: possible buffer overflow. Prefer strncpy/snprintf or std::string.'],
  strcat: ['medium', 'strcat() does not check the destination size: possible buffer overflow.'],
  sprintf: ['medium', 'sprintf() does not check the buffer size. Prefer snprintf().'],
  system: ['high', 'system() runs a shell command; building it from input allows command injection.'] };

// Walks clang's JSON in print order, keeping track of the current file and line (clang only prints them when they change).
function walkAst(root, project, onNode) {
  const cur = { file: '', line: 0 };
  const take = (loc) => {
    if (!loc || typeof loc !== 'object') return null;
    if (loc.spellingLoc || loc.expansionLoc) { take(loc.spellingLoc); return take(loc.expansionLoc); }
    if (loc.file) cur.file = loc.file;
    if (loc.line) cur.line = loc.line;
    return { file: cur.file, line: cur.line };
  };
  const visit = (n, ctx) => {
    if (!n || typeof n !== 'object') return;
    const at = take(n.loc);
    const begin = n.range ? take(n.range.begin) : null;
    const end = n.range ? take(n.range.end) : null;
    const next = onNode(n, { at: at ?? begin, begin, end }, ctx) ?? ctx;
    if (Array.isArray(n.inner)) for (const c of n.inner) visit(c, next);
  };
  visit(root, { fn: '', cls: '', inProject: false });
}

function analyseAst(json, relFile, mirrorRoot) {
  const symbols = []; const calls = []; const news = []; const refs = []; const diags = [];
  const mine = (f) => f && path.relative(mirrorRoot, f).split(path.sep).join('/') === relFile;
  const complexity = (fnNode) => {
    let c = 1;
    const w = (n) => { if (!n || typeof n !== 'object') return; if (['IfStmt', 'ForStmt', 'WhileStmt', 'DoStmt', 'CaseStmt', 'CXXForRangeStmt', 'ConditionalOperator', 'CXXCatchStmt'].includes(n.kind)) c++;
      if (n.kind === 'BinaryOperator' && (n.opcode === '&&' || n.opcode === '||')) c++; if (n.kind === 'LambdaExpr') return; (n.inner ?? []).forEach(w); };
    (fnNode.inner ?? []).filter((x) => x.kind === 'CompoundStmt').forEach(w);
    return c;
  };
  const calleeName = (n) => {
    let x = n.inner?.[0];
    while (x && (x.kind === 'ImplicitCastExpr' || x.kind === 'ParenExpr')) x = x.inner?.[0];
    if (!x) return null;
    if (x.kind === 'DeclRefExpr') return { name: x.referencedDecl?.name, recv: '' };
    if (x.kind === 'MemberExpr') return { name: x.name, recv: x.inner?.[0]?.referencedDecl?.name ?? '' };
    if (x.kind === 'UnresolvedLookupExpr') return { name: x.name, recv: '' };
    return null;
  };
  walkAst(json, null, (n, loc, ctx) => {
    const here = mine(loc.at?.file) || mine(loc.begin?.file);
    if (n.isImplicit) return { ...ctx, skip: true };
    if (ctx.skip) return ctx;
    const line = loc.at?.line || loc.begin?.line || 1;
    const endLine = loc.end?.line || line;
    switch (n.kind) {
      case 'FunctionDecl': case 'CXXMethodDecl': case 'CXXConstructorDecl': case 'CXXDestructorDecl': {
        if (!here) return { ...ctx, fn: n.name, inProject: false };
        const params = (n.inner ?? []).filter((x) => x.kind === 'ParmVarDecl').map((p) => `${p.type?.qualType ?? ''} ${p.name ?? ''}`.trim());
        const qt = n.type?.qualType ?? '';
        const isDef = (n.inner ?? []).some((x) => x.kind === 'CompoundStmt');
        const cls = ctx.cls;
        const kind = n.kind === 'CXXConstructorDecl' ? 'constructor' : n.kind === 'CXXDestructorDecl' ? 'destructor' : n.kind === 'CXXMethodDecl' || cls ? 'method' : 'function';
        const qual = cls ? `${cls}::${n.name}` : n.name;
        symbols.push({ name: n.name, qual, kind, line, endLine, params, returns: qt.includes('(') ? qt.slice(0, qt.indexOf('(')).trim() : '', parent: cls, scope: cls ? 'class' : (n.storageClass === 'static' ? 'file' : 'global'),
          definition: isDef, complexity: isDef ? complexity(n) : undefined, virtual: !!n.virtual, stmts: isDef ? ((n.inner ?? []).find((x) => x.kind === 'CompoundStmt')?.inner?.length ?? 0) : 0 });
        return { ...ctx, fn: qual, inProject: true };
      }
      case 'CXXRecordDecl': case 'RecordDecl': {
        if (!here || !n.name || !n.completeDefinition) return { ...ctx, cls: n.name || ctx.cls };
        symbols.push({ name: n.name, qual: ctx.cls ? `${ctx.cls}::${n.name}` : n.name, kind: n.tagUsed === 'struct' ? 'struct' : n.tagUsed === 'union' ? 'union' : 'class', line, endLine,
          bases: (n.bases ?? []).map((b) => b.type?.qualType ?? '').filter(Boolean), scope: 'global' });
        return { ...ctx, cls: n.name };
      }
      case 'FieldDecl': if (here) symbols.push({ name: n.name, qual: `${ctx.cls}::${n.name}`, kind: 'field', line, endLine: line, type: n.type?.qualType, parent: ctx.cls, scope: 'class' }); return ctx;
      case 'EnumDecl': if (here && n.name) symbols.push({ name: n.name, qual: n.name, kind: 'enum', line, endLine, scope: 'global' }); return ctx;
      case 'VarDecl': {
        if (!here) return ctx;
        if (!ctx.fn) symbols.push({ name: n.name, qual: n.name, kind: n.type?.qualType?.startsWith('const') ? 'constant' : 'variable', line, endLine: line, type: n.type?.qualType, scope: n.storageClass === 'static' ? 'file' : 'global' });
        else { symbols.push({ name: n.name, qual: `${ctx.fn}.${n.name}`, kind: 'local', line, endLine: line, type: n.type?.qualType, parent: ctx.fn, scope: 'local' });
          const t = (n.type?.qualType ?? '').replace(/[*&]|\bconst\b|<.*>/g, '').trim().split('::').pop(); if (t && /^[A-Z_]\w*$/.test(t)) news.push({ name: t, line, from: ctx.fn }); }
        return ctx;
      }
      case 'CallExpr': case 'CXXMemberCallExpr': case 'CXXOperatorCallExpr': {
        if (!ctx.inProject || n.kind === 'CXXOperatorCallExpr') return ctx;
        const c = calleeName(n);
        if (c?.name) {
          calls.push({ name: c.name, recv: c.recv, full: c.recv ? `${c.recv}.${c.name}` : c.name, line, from: ctx.fn });
          if (Object.hasOwn(RISKY_C, c.name) && !c.recv) diags.push({ line, severity: RISKY_C[c.name][0], rule: 'security', source: 'analysis', message: `Potential security risk: ${c.name}(). ${RISKY_C[c.name][1]}` });
        }
        return ctx;
      }
      case 'CXXNewExpr': case 'CXXTemporaryObjectExpr': {
        if (!ctx.inProject) return ctx;
        const t = (n.type?.qualType ?? '').replace(/[*&]|\bconst\b|<.*>/g, '').trim().split('::').pop();
        if (t && /^[A-Za-z_]\w*$/.test(t)) news.push({ name: t, line, from: ctx.fn });
        return ctx;
      }
      case 'DeclRefExpr': if (ctx.inProject && n.referencedDecl?.name) refs.push([n.referencedDecl.name, line]); return ctx;
      case 'MemberExpr': if (ctx.inProject && n.name) refs.push([n.name, line]); return ctx;
      default: return ctx;
    }
  });
  return { symbols, calls, news, refs: refs.slice(0, 4000), diags };
}

// C++ statements that use std:: are dropped from the copy without system headers. Calls inside them are recovered from
// the tokens of each function body (clang gives the exact body lines); they are marked inferred, never confirmed.
const KEYWORDS = new Set('if for while switch return sizeof catch alignof decltype static_cast dynamic_cast reinterpret_cast const_cast new delete throw typeid noexcept case do else'.split(' '));
function addTokenCalls(src, out) {
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""').split('\n');
  const have = new Set(out.calls.map((c) => `${c.name}@${c.line}`));
  for (const fn of out.symbols.filter((x) => x.definition && x.endLine >= x.line)) {
    for (let ln = fn.line; ln <= fn.endLine && ln <= clean.length; ln++) {
      const text = ln === fn.line ? clean[ln - 1].slice(clean[ln - 1].indexOf('{') + 1 || clean[ln - 1].length) : clean[ln - 1];
      for (const m of text.matchAll(/(?:([A-Za-z_]\w*)\s*(?:\.|->)\s*)?\b([A-Za-z_]\w*)\s*\(/g)) {
        const name = m[2];
        if (KEYWORDS.has(name) || have.has(`${name}@${ln}`)) continue;
        have.add(`${name}@${ln}`);
        out.calls.push({ name, recv: m[1] ?? '', full: m[1] ? `${m[1]}.${name}` : name, line: ln, from: fn.qual, inferred: true });
      }
    }
  }
}

// Real compiler warnings and errors for one file (with the system headers).
async function compilerDiags(root, rel, cpp, t) {
  const cmd = cpp ? (t.clangxx ? 'clang++' : t.gxx ? 'g++' : null) : (t.clang ? 'clang' : t.gcc ? 'gcc' : null);
  if (!cmd) return { diags: [], tool: null };
  const header = /\.(h|hpp|hh|hxx)$/i.test(rel);
  const args = ['-fsyntax-only', '-Wall', '-Wextra', '-fno-color-diagnostics', '-I', '.', ...(cpp ? ['-std=gnu++17'] : ['-std=gnu17']), ...(header ? ['-x', cpp ? 'c++-header' : 'c-header'] : []), rel];
  const r = await sandboxedExec(cmd, args, { cwd: root, timeoutMs: 25_000, stdin: '' });
  const diags = [];
  const re = /^(.+?):(\d+):(?:\d+:)?\s*(fatal error|error|warning):\s*(.+?)(?:\s*\[(-W[\w-]+)\])?$/;
  for (const l of (r.stderr || '').split('\n')) {
    const m = re.exec(l.trim());
    if (!m || path.normalize(m[1]) !== path.normalize(rel)) continue;
    const flag = m[5] ?? '';
    const sev = m[3] !== 'warning' ? 'critical' : /uninitialized|return-type|array-bounds|format-security|null/.test(flag) ? 'high' : /unused/.test(flag) ? 'low' : 'medium';
    const rule = m[3] !== 'warning' ? 'compile-error' : /unused-variable|unused-but-set/.test(flag) ? 'unused-variable' : /unused-function/.test(flag) ? 'unused-function' : /unused-parameter/.test(flag) ? 'unused-parameter' : 'compiler-warning';
    if (rule === 'unused-parameter') continue; // parameters are often required by a signature
    diags.push({ line: Number(m[2]), severity: sev, rule, source: 'compiler', message: `${m[3] === 'warning' ? 'Compiler warning' : 'Compile error'}: ${m[4]}${flag ? ` (${flag})` : ''}` });
  }
  return { diags: diags.slice(0, 60), tool: cmd };
}

// Analyses the given C/C++ files of a project. `all` lists every C/C++ file (so headers resolve in the copy).
export async function analyseC(root, files, all) {
  const t = cTools();
  const results = [];
  let mirror = null;
  const astTool = (cpp) => (cpp ? (t.clangxx ? 'clang++' : null) : (t.clang ? 'clang' : null));
  try {
    if (t.clangxx && all.some((f) => isCpp(f) || /\.h$/i.test(f))) {
      mirror = await fs.mkdtemp(path.join(os.tmpdir(), 'byterush-intel-c-'));
      for (const rel of all) {
        const src = await fs.readFile(path.join(root, rel), 'utf8').catch(() => '');
        const dest = path.join(mirror, rel);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, src.split('\n').map((l) => (/^[ \t]*#[ \t]*include[ \t]*</.test(l) ? '' : l)).join('\n'));
      }
    }
    for (const rel of files) {
      const src = await fs.readFile(path.join(root, rel), 'utf8').catch(() => '');
      const cpp = isCpp(rel) || (/\.h$/i.test(rel) && /\b(class|namespace|template|public:|private:)\b/.test(src));
      const out = { path: rel, lines: src.split('\n').length, imports: includesOf(src).map((i) => ({ module: i.module, system: i.system, line: i.line, names: [], bound: [] })), symbols: [], calls: [], news: [], refs: [], diags: [], entry: false, doc: '' };
      const lead = /^\s*(?:\/\/\s?(.*)|\/\*\*?\s*([\s\S]*?)\*\/)/.exec(src);
      out.doc = (lead?.[1] ?? lead?.[2] ?? '').replace(/^\s*\*\s?/gm, '').trim().split('\n')[0].slice(0, 200);
      const tool = astTool(cpp);
      const header = /\.(h|hpp|hh|hxx)$/i.test(rel);
      // C: the real file with the real headers (the C library headers are small). C++: the copy without <...> headers.
      const base = cpp ? mirror : root;
      if (tool && base) {
        const file = path.join(base, rel);
        const r = await sandboxedExec(tool, ['-fsyntax-only', '-ferror-limit=0', '-w', '-Xclang', '-ast-dump=json', '-I', base, '-I', path.dirname(file), ...(cpp ? ['-std=gnu++17'] : ['-std=gnu17']), ...(header ? ['-x', cpp ? 'c++-header' : 'c-header'] : []), file], { cwd: base, timeoutMs: 25_000, stdin: '', maxOut: 48 * 1024 * 1024 });
        try {
          const a = analyseAst(JSON.parse(r.stdout), rel, base);
          Object.assign(out, { symbols: a.symbols, calls: a.calls, news: a.news, refs: a.refs }); out.diags.push(...a.diags);
          out.structure = 'clang';
          if (cpp) addTokenCalls(src, out);
        } catch { out.structure = 'unavailable'; }
      } else out.structure = 'unavailable';
      out.entry = out.symbols.some((s) => s.name === 'main' && s.kind === 'function' && s.definition);
      const cd = await compilerDiags(root, rel, cpp, t);
      out.diags.push(...cd.diags);
      out.compiler = cd.tool;
      results.push(out);
    }
  } finally { if (mirror) await fs.rm(mirror, { recursive: true, force: true }).catch(() => {}); }
  return results;
}
