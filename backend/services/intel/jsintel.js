// Project Intelligence: JavaScript analyzer. Parses with acorn (the standard JS parser; acorn-loose when the file has a
// syntax error, so half-written files still show their structure) and walks the syntax tree with real scope tracking:
// every declaration lives in a function or block scope, and every identifier is resolved against those scopes.
// Nothing is executed.
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import * as acorn from 'acorn';
import * as loose from 'acorn-loose';

const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
// Globals a browser or Node program may use without declaring them.
const GLOBALS = new Set(('globalThis window self document navigator location history console process require module exports __dirname __filename Buffer global ' +
  'setTimeout clearTimeout setInterval clearInterval setImmediate clearImmediate queueMicrotask structuredClone fetch Request Response Headers URL URLSearchParams FormData Blob File FileReader ' +
  'AbortController AbortSignal Event EventTarget CustomEvent TextEncoder TextDecoder WebSocket Worker MessageChannel performance crypto atob btoa alert confirm prompt localStorage sessionStorage ' +
  'requestAnimationFrame cancelAnimationFrame getComputedStyle matchMedia HTMLElement Element Node NodeList customElements IntersectionObserver ResizeObserver MutationObserver Image Audio ' +
  'Object Array String Number Boolean Symbol BigInt Function Math JSON Date RegExp Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError Promise Proxy Reflect ' +
  'Map Set WeakMap WeakSet WeakRef FinalizationRegistry ArrayBuffer SharedArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array ' +
  'Float64Array BigInt64Array BigUint64Array Atomics Intl NaN Infinity undefined isNaN isFinite parseInt parseFloat encodeURI decodeURI encodeURIComponent decodeURIComponent escape unescape eval ' +
  'arguments Iterator test describe it expect beforeEach afterEach beforeAll afterAll jest').split(/\s+/));

const OPTS = { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true };

function parse(src) {
  try { return { ast: acorn.parse(src, OPTS) }; } catch (e1) {
    try { return { ast: acorn.parse(src, { ...OPTS, sourceType: 'script' }) }; } catch { /* report the module error */ }
    return { ast: loose.parse(src, OPTS), error: { line: e1.loc?.line ?? 1, message: String(e1.message).replace(/\s*\(\d+:\d+\)$/, '') } };
  }
}

const fnName = (n, parent) => n.id?.name || (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier' ? parent.id.name : parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition' || parent?.type === 'Property' ? (parent.key?.name ?? parent.key?.value) : parent?.type === 'AssignmentExpression' ? memberText(parent.left) : '');
const memberText = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'ThisExpression' ? 'this' : n?.type === 'MemberExpression' && !n.computed ? `${memberText(n.object)}.${n.property.name ?? n.property.value}` : '');
const paramText = (p) => (p.type === 'Identifier' ? p.name : p.type === 'AssignmentPattern' ? `${paramText(p.left)}=…` : p.type === 'RestElement' ? `...${paramText(p.argument)}` : p.type === 'ObjectPattern' ? '{…}' : p.type === 'ArrayPattern' ? '[…]' : '?');
const patternNames = (p, out = []) => {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p);
  else if (p.type === 'ObjectPattern') p.properties.forEach((q) => patternNames(q.type === 'RestElement' ? q.argument : q.value, out));
  else if (p.type === 'ArrayPattern') p.elements.forEach((q) => patternNames(q, out));
  else if (p.type === 'AssignmentPattern') patternNames(p.left, out);
  else if (p.type === 'RestElement') patternNames(p.argument, out);
  return out;
};
const isFn = (n) => n && (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression');
const CHILD_SKIP = new Set(['type', 'loc', 'start', 'end', 'range', 'raw']);
const children = (n) => {
  const out = [];
  for (const k in n) {
    if (CHILD_SKIP.has(k)) continue;
    const v = n[k];
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === 'string') out.push([k, x]); }
    else if (v && typeof v.type === 'string') out.push([k, v]);
  }
  return out;
};

export function analyseJs(path, src) {
  const out = { path, lines: src.split('\n').length, imports: [], exports: [], symbols: [], calls: [], refs: [], news: [], diags: [], entry: false, doc: '' };
  const { ast, error } = parse(src);
  if (error) { out.parseError = error; out.diags.push({ line: error.line, severity: 'critical', rule: 'syntax', source: 'parser', message: `Syntax error: ${error.message}.` }); }
  const lead = /^\s*(?:\/\/\s?(.*)|\/\*\*?\s*([\s\S]*?)\*\/)/.exec(src.replace(/^#!.*\n/, ''));
  out.doc = (lead?.[1] ?? lead?.[2] ?? '').replace(/^\s*\*\s?/gm, '').trim().split('\n')[0].slice(0, 200);

  // ---- scopes ----
  const scopes = []; // stack of { kind, decls: Map(name -> decl), fnQual }
  const allDecls = [];
  const push = (kind, fnQual) => scopes.push({ kind, decls: new Map(), fnQual });
  const pop = () => scopes.pop();
  const declare = (id, kind, extra = {}) => {
    const target = kind === 'var' || kind === 'function' || kind === 'param' ? [...scopes].reverse().find((s) => s.kind !== 'block') ?? scopes[0] : scopes[scopes.length - 1];
    const d = { name: id.name, kind, line: id.loc.start.line, used: false, scope: target === scopes[0] ? 'global' : 'local', fnQual: target.fnQual, ...extra };
    if (!target.decls.has(id.name)) { target.decls.set(id.name, d); allDecls.push(d); }
    return d;
  };
  const resolve = (name) => { for (let i = scopes.length - 1; i >= 0; i--) { const d = scopes[i].decls.get(name); if (d) return d; } return null; };
  const unresolved = [];

  // Hoisting: functions and var declarations are visible in their whole function body.
  const hoist = (body) => {
    const walkH = (n) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'FunctionDeclaration' && n.id) { declare(n.id, 'function'); return; }
      if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach((d) => patternNames(d.id).forEach((id) => declare(id, 'var')));
      if (isFn(n) || n.type === 'ClassDeclaration' || n.type === 'ClassExpression') return;
      for (const [, c] of children(n)) walkH(c);
    };
    (Array.isArray(body) ? body : [body]).forEach(walkH);
  };
  const blockDecls = (stmts) => {
    for (const s of stmts) {
      const d = s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration' ? s.declaration : s;
      if (!d) continue;
      if (d.type === 'VariableDeclaration' && d.kind !== 'var') d.declarations.forEach((v) => patternNames(v.id).forEach((id) => declare(id, d.kind)));
      if (d.type === 'ClassDeclaration' && d.id) declare(d.id, 'class');
    }
  };

  const fnStack = [''];
  const classStack = [];
  const addSymbol = (s) => out.symbols.push(s);
  const complexity = (fn) => {
    let c = 1;
    const w = (n) => {
      if (!n || typeof n.type !== 'string') return;
      if (n !== fn && isFn(n)) return;
      if (['IfStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'CatchClause', 'ConditionalExpression'].includes(n.type)) c++;
      else if (n.type === 'SwitchCase' && n.test) c++;
      else if (n.type === 'LogicalExpression' && (n.operator === '&&' || n.operator === '||' || n.operator === '??')) c++;
      for (const [, ch] of children(n)) w(ch);
    };
    w(fn.body);
    return c;
  };
  const shapeHash = (body) => {
    const strip = (n) => { if (!n || typeof n !== 'object') return n; if (Array.isArray(n)) return n.map(strip); const o = {}; for (const k of Object.keys(n).sort()) { if (CHILD_SKIP.has(k) || k === 'name') continue; o[k] = strip(n[k]); } return o; };
    return createHash('md5').update(JSON.stringify(strip(body))).digest('hex').slice(0, 16);
  };
  const unreachable = (stmts) => {
    for (let i = 0; i < stmts.length - 1; i++) {
      const s = stmts[i];
      if (['ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement'].includes(s.type)) {
        const nxt = stmts[i + 1];
        if (nxt.type === 'FunctionDeclaration' || (nxt.type === 'VariableDeclaration' && nxt.kind === 'var' && nxt.declarations.every((d) => !d.init))) continue; // hoisted, not "run"
        out.diags.push({ line: nxt.loc.start.line, severity: 'medium', rule: 'unreachable', source: 'parser', message: `This code can never run: the line before it always leaves with "${s.type.replace('Statement', '').toLowerCase()}".` });
        break;
      }
    }
  };

  const visitFunction = (n, parent) => {
    const name = fnName(n, parent) || '(anonymous)';
    const cls = classStack[classStack.length - 1];
    const isMethod = parent?.type === 'MethodDefinition';
    const qual = isMethod && cls ? `${cls}.${name}` : fnStack[fnStack.length - 1] && name !== '(anonymous)' && parent?.type !== 'VariableDeclarator' ? `${fnStack[fnStack.length - 1]}.${name}` : name;
    if (name !== '(anonymous)') {
      let returns = '';
      const findRet = (x) => { if (!x || typeof x.type !== 'string' || returns) return; if (x !== n && isFn(x)) return; if (x.type === 'ReturnStatement' && x.argument) { returns = '(returns a value)'; return; } for (const [, c] of children(x)) findRet(c); };
      if (n.body.type !== 'BlockStatement') returns = '(returns a value)'; else findRet(n.body);
      addSymbol({ name, qual, kind: isMethod ? (name === 'constructor' ? 'constructor' : 'method') : 'function', line: n.loc.start.line, endLine: n.loc.end.line,
        params: n.params.map(paramText), returns, parent: isMethod ? cls : (fnStack[fnStack.length - 1] || ''), scope: isMethod ? 'class' : (scopes.length > 1 ? 'local' : 'global'),
        complexity: complexity(n), async: n.async, hash: n.body.type === 'BlockStatement' && n.body.body.length >= 4 ? shapeHash(n.body) : null, stmts: n.body.type === 'BlockStatement' ? n.body.body.length : 1 });
    }
    fnStack.push(name !== '(anonymous)' ? qual : fnStack[fnStack.length - 1]);
    push('function', fnStack[fnStack.length - 1]);
    if (n.type === 'FunctionExpression' && n.id) declare(n.id, 'function');
    n.params.forEach((p) => patternNames(p).forEach((id) => declare(id, 'param')));
    for (const p of n.params) visit(p, n, 'param');
    if (n.body.type === 'BlockStatement') { hoist(n.body.body); blockDecls(n.body.body); unreachable(n.body.body); n.body.body.forEach((s) => visit(s, n.body)); }
    else visit(n.body, n);
    pop(); fnStack.pop();
  };

  const visit = (n, parent, role) => {
    if (!n || typeof n.type !== 'string') return;
    switch (n.type) {
      case 'Program': {
        push('module', '');
        hoist(n.body); blockDecls(n.body); unreachable(n.body);
        n.body.forEach((s) => visit(s, n));
        return; // module scope stays for the unused check
      }
      case 'ImportDeclaration': {
        const names = n.specifiers.map((s) => ({ local: s.local.name, imported: s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : (s.imported.name ?? s.imported.value) }));
        out.imports.push({ module: n.source.value, names: names.map((x) => x.imported), bound: names.map((x) => x.local), aliases: Object.fromEntries(names.map((x) => [x.local, x.imported])), line: n.loc.start.line, kind: 'import' });
        n.specifiers.forEach((s) => declare(s.local, 'import', { module: n.source.value }));
        return;
      }
      case 'ExportNamedDeclaration': case 'ExportDefaultDeclaration': case 'ExportAllDeclaration': {
        if (n.type === 'ExportAllDeclaration') { out.imports.push({ module: n.source.value, names: ['*'], bound: [], line: n.loc.start.line, kind: 're-export' }); out.exports.push('*'); return; }
        if (n.source) { out.imports.push({ module: n.source.value, names: n.specifiers.map((s) => s.local.name ?? s.local.value), bound: [], line: n.loc.start.line, kind: 're-export' }); }
        const d = n.declaration;
        if (n.type === 'ExportDefaultDeclaration') out.exports.push('default');
        if (d?.id?.name) out.exports.push(d.id.name);
        if (d?.type === 'VariableDeclaration') d.declarations.forEach((v) => patternNames(v.id).forEach((id) => out.exports.push(id.name)));
        if (!n.source) for (const s of n.specifiers ?? []) { out.exports.push(s.exported.name ?? s.exported.value); const r = resolve(s.local.name); if (r) r.used = true; }
        if (d) visit(d, n);
        return;
      }
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression':
        visitFunction(n, parent); return;
      case 'ClassDeclaration': case 'ClassExpression': {
        const name = n.id?.name || (parent?.type === 'VariableDeclarator' ? parent.id.name : '(anonymous class)');
        addSymbol({ name, qual: name, kind: 'class', line: n.loc.start.line, endLine: n.loc.end.line, bases: n.superClass ? [memberText(n.superClass) || '(expression)'] : [], scope: scopes.length > 1 ? 'local' : 'global' });
        if (n.superClass) visit(n.superClass, n);
        classStack.push(name); push('block', fnStack[fnStack.length - 1]);
        if (n.type === 'ClassExpression' && n.id) declare(n.id, 'class');
        n.body.body.forEach((m) => {
          if (m.type === 'MethodDefinition') { if (m.computed) visit(m.key, m); visitFunction(m.value, m); }
          else if (m.type === 'PropertyDefinition') { if (m.computed) visit(m.key, m); if (m.value) { if (isFn(m.value)) visitFunction(m.value, m); else visit(m.value, m); } }
          else visit(m, n.body);
        });
        pop(); classStack.pop();
        return;
      }
      case 'BlockStatement': case 'StaticBlock': {
        push('block', fnStack[fnStack.length - 1]); blockDecls(n.body); unreachable(n.body); n.body.forEach((s) => visit(s, n)); pop(); return;
      }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': {
        push('block', fnStack[fnStack.length - 1]);
        const init = n.init ?? n.left;
        if (init?.type === 'VariableDeclaration' && init.kind !== 'var') init.declarations.forEach((v) => patternNames(v.id).forEach((id) => declare(id, init.kind)));
        for (const [, c] of children(n)) visit(c, n);
        pop(); return;
      }
      case 'CatchClause': {
        push('block', fnStack[fnStack.length - 1]);
        patternNames(n.param).forEach((id) => declare(id, 'param'));
        visit(n.body, n); pop(); return;
      }
      case 'VariableDeclarator': {
        if (scopes.length === 1) patternNames(n.id).forEach((id) => {
          const isF = isFn(n.init) || n.init?.type === 'ClassExpression';
          if (!isF) addSymbol({ name: id.name, qual: id.name, kind: parent?.kind === 'const' && /^[A-Z0-9_]+$/.test(id.name) ? 'constant' : 'variable', line: id.loc.start.line, endLine: id.loc.start.line, scope: 'global', declKind: parent?.kind });
        });
        if (n.init?.type === 'CallExpression' && n.init.callee.type === 'Identifier' && n.init.callee.name === 'require' && n.init.arguments[0]?.type === 'Literal' && typeof n.init.arguments[0].value === 'string') {
          // const x = require('m') / const { a, b: c } = require('m'): a real import with the names it binds.
          const ids = patternNames(n.id).map((x) => x.name);
          const obj = n.id.type === 'ObjectPattern';
          out.imports.push({ module: n.init.arguments[0].value, names: obj ? n.id.properties.map((p) => p.key?.name).filter(Boolean) : ['default'], bound: ids, line: n.loc.start.line, kind: 'require',
            aliases: obj ? Object.fromEntries(n.id.properties.filter((p) => p.value?.type === 'Identifier').map((p) => [p.value.name, p.key?.name])) : { [ids[0]]: 'default' } });
          patternNames(n.id).forEach((id) => { const d = resolve(id.name); if (d) { d.kind = 'import'; d.module = n.init.arguments[0].value; } });
          return;
        }
        visit(n.id, n, 'decl'); if (n.init) visit(n.init, n);
        return;
      }
      case 'CallExpression': case 'NewExpression': {
        const c = n.callee;
        const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? (c.property.name ?? '') : '';
        const recv = c.type === 'MemberExpression' ? memberText(c.object) : '';
        const full = c.type === 'Identifier' ? c.name : memberText(c);
        if (name === 'require' && c.type === 'Identifier' && n.arguments[0]?.type === 'Literal' && typeof n.arguments[0].value === 'string') {
          out.imports.push({ module: n.arguments[0].value, names: ['default'], bound: [], line: n.loc.start.line, kind: 'require' });
        }
        if (n.type === 'NewExpression' && name) out.news.push({ name, line: n.loc.start.line, from: fnStack[fnStack.length - 1] });
        else if (name && name !== 'require') out.calls.push({ name, recv, full, line: n.loc.start.line, from: fnStack[fnStack.length - 1] });
        const argDynamic = n.arguments[0] && n.arguments[0].type !== 'Literal' && !(n.arguments[0].type === 'TemplateLiteral' && n.arguments[0].expressions.length === 0);
        if ((full === 'eval' || (n.type === 'NewExpression' && name === 'Function')) || (/^(child_process\.)?(exec|execSync)$/.test(full) && argDynamic) || full === 'document.write')
          out.diags.push({ line: n.loc.start.line, severity: 'high', rule: 'security', source: 'analysis', message: `Potential security risk: ${full === 'Function' ? 'new Function' : full}(). ${full.includes('exec') ? 'Building a shell command from variables allows command injection.' : full === 'document.write' ? 'document.write can inject unescaped HTML.' : 'Running strings as code is dangerous if any part comes from input.'}` });
        if (c.type === 'Identifier') { const d = resolve(c.name); if (d) d.used = true; else unresolved.push({ name: c.name, line: c.loc.start.line }); out.refs.push([c.name, c.loc.start.line]); }
        else visit(c, n);
        n.arguments.forEach((a) => visit(a, n));
        return;
      }
      case 'ImportExpression': {
        if (n.source.type === 'Literal') out.imports.push({ module: n.source.value, names: ['*'], bound: [], line: n.loc.start.line, kind: 'dynamic' });
        visit(n.source, n); return;
      }
      case 'AssignmentExpression': {
        const lt = memberText(n.left);
        if (lt === 'module.exports' || lt.startsWith('exports.') || lt.startsWith('module.exports.')) out.exports.push(lt.split('.').pop() === 'exports' ? 'default' : lt.split('.').pop());
        if (n.left.type === 'MemberExpression' && !n.left.computed && n.left.property.name === 'innerHTML' && n.right.type !== 'Literal')
          out.diags.push({ line: n.loc.start.line, severity: 'medium', rule: 'security', source: 'analysis', message: 'Potential security risk: setting innerHTML from a variable can inject HTML or scripts (XSS). Use textContent for text.' });
        if (n.left.type === 'Identifier') { const d = resolve(n.left.name); if (!d) unresolved.push({ name: n.left.name, line: n.left.loc.start.line, write: true }); }
        else visit(n.left, n);
        visit(n.right, n);
        return;
      }
      case 'MemberExpression': {
        visit(n.object, n);
        if (n.computed) visit(n.property, n); else if (n.property.name) out.refs.push([n.property.name, n.property.loc.start.line]);
        return;
      }
      case 'Property': {
        if (n.computed) visit(n.key, n);
        if (n.shorthand && n.value.type === 'Identifier' && role !== 'pattern') { visit(n.value, n); return; }
        if (isFn(n.value)) visitFunction(n.value, n); else visit(n.value, n, role);
        return;
      }
      case 'ObjectPattern': case 'ArrayPattern': case 'AssignmentPattern': case 'RestElement': {
        for (const [k, c] of children(n)) visit(c, n, k === 'right' ? undefined : 'pattern');
        return;
      }
      case 'LabeledStatement': visit(n.body, n); return;
      case 'BreakStatement': case 'ContinueStatement': return;
      case 'Identifier': {
        if (role === 'decl' || role === 'param' || role === 'pattern') return;
        const d = resolve(n.name);
        if (d) d.used = true; else unresolved.push({ name: n.name, line: n.loc.start.line });
        out.refs.push([n.name, n.loc.start.line]);
        return;
      }
      default:
        for (const [k, c] of children(n)) visit(c, n, n.type === 'VariableDeclaration' && k === 'declarations' ? undefined : undefined);
    }
  };
  visit(ast, null);

  // Entry point: a file that does work at the top level (not only declarations / exports).
  out.entry = ast.body.some((s) => s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression');
  // Unused declarations (exports and things used through `arguments` or eval are left alone).
  const exported = new Set(out.exports);
  const hasEval = out.calls.some((c) => c.full === 'eval');
  for (const d of allDecls) {
    if (d.used || hasEval || d.name.startsWith('_') || exported.has(d.name)) continue;
    if (d.kind === 'import') out.diags.push({ line: d.line, severity: 'low', rule: 'unused-import', source: 'analysis', name: d.name, message: `"${d.name}" is imported from "${d.module}" but never used in this file.` });
    else if (d.kind === 'param') continue; // unused parameters are often required by a signature
    else if (d.kind === 'function' || d.kind === 'class') continue; // reported project-wide (it may be used from another file)
    else if (d.scope === 'local') out.diags.push({ line: d.line, severity: 'low', rule: 'unused-variable', source: 'analysis', name: d.name, message: `"${d.name}" is declared${d.fnQual ? ` in ${d.fnQual}()` : ''} but never used.` });
    else out.diags.push({ line: d.line, severity: 'info', rule: 'unused-variable', source: 'analysis', name: d.name, message: `Top-level "${d.name}" is declared but never used in this file (and not exported).` });
  }
  const seenU = new Set();
  for (const u of unresolved) {
    if (GLOBALS.has(u.name) || seenU.has(u.name)) continue;
    seenU.add(u.name);
    out.diags.push({ line: u.line, severity: u.write ? 'medium' : 'high', rule: 'undefined', source: 'analysis', name: u.name,
      message: u.write ? `"${u.name}" is assigned without being declared: it becomes an accidental global (or throws in strict mode).` : `"${u.name}" is used but never declared or imported here, and it is not a known global. It throws ReferenceError if this line runs.` });
  }
  if (out.refs.length > 4000) out.refs.length = 4000;
  return out;
}
export const isNodeBuiltin = (m) => NODE_BUILTINS.has(m);
