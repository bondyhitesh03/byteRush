// Project Intelligence: real projects in four languages, analysed through the API.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startServer } from './helpers.mjs';

const has = (cmd, args = ['--version']) => { try { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000 }); return r.status === 0 && !/xcode-select|install/i.test(r.stderr || ''); } catch { return false; } };
const hasPy = has(process.platform === 'win32' ? 'python' : 'python3');
const hasJava = has('javac', ['-version']);
const hasClang = has('clang++');
let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });
const analyse = async (name, lang, extra = {}) => { const r = await srv.call('POST', `/api/intel/${encodeURIComponent(name)}/analyze`, extra, { 'x-language': lang }); assert.equal(r.status, 'ok', r.message); return r.model; };
const sym = (m, file, qual) => m.files.find((f) => f.path === file)?.symbols.find((s) => s.qual === qual);
const issue = (m, rule, file) => m.issues.find((x) => x.rule === rule && (!file || x.file === file));

test('JavaScript: imports, call graph, cycles, missing modules, unused code, incremental re-analysis', async () => {
  const H = { 'x-language': 'js' };
  const files = [
    { path: 'main.js', content: "import { login } from './auth.js';\nimport { render } from './ui/view.js';\nlogin('a', 'b');\nrender();\n" },
    { path: 'auth.js', content: "// Signing in.\nimport { hash } from './crypto.js';\nimport { audit } from './log.js';\nexport function login(u, p) { audit(u); return check(u, hash(p)); }\nfunction check(u, h) { return u === h; }\nexport function unusedHelper() { return 1; }\n" },
    { path: 'crypto.js', content: "import { audit } from './log.js';\nexport function hash(s) { audit(s); return s.split('').reverse().join(''); }\n" },
    { path: 'log.js', content: "import { hash } from './crypto.js';\nimport missing from './nope.js';\nexport function audit(x) { return hash(String(x)); }\n" },
    { path: 'ui/view.js', content: "export function render() { const unused = 2; return document.title + undefinedThing; }\n" },
    { path: 'auth.test.js', content: "import { login } from './auth.js';\ntest('login', () => { expect(login('a','a')).toBe(true); });\n" },
  ];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Shop JS', main: 'main.js', files }, H)).status, 'ok');
  const m = await analyse('Shop JS', 'js');
  assert.equal(m.capabilities.js.level, 'full');
  assert.ok(m.edges.some((e) => e.from === 'main.js' && e.to === 'auth.js'), 'main imports auth');
  assert.ok(m.edges.some((e) => e.from === 'main.js' && e.to === 'ui/view.js'), 'nested folder import resolves');
  const login = sym(m, 'auth.js', 'login'); const hash = sym(m, 'crypto.js', 'hash');
  assert.ok(m.calls.some((c) => c.from === 'file:main.js' && c.to === login.id && c.confidence === 'confirmed'), 'top-level call to an imported function');
  assert.ok(m.calls.some((c) => c.from === login.id && c.to === hash.id), 'login calls hash in another file');
  assert.ok(m.calls.some((c) => c.from === login.id && c.to === sym(m, 'auth.js', 'check').id), 'same-file call');
  const cyc = issue(m, 'circular'); assert.ok(cyc && cyc.files.includes('crypto.js') && cyc.files.includes('log.js'), 'crypto <-> log cycle');
  assert.ok(issue(m, 'missing-module', 'log.js'), 'missing ./nope.js');
  assert.ok(issue(m, 'unused-function', 'auth.js')?.message.includes('unusedHelper'));
  assert.ok(!m.issues.some((x) => x.rule === 'unused-function' && x.name === 'check'), 'check is used');
  assert.ok(issue(m, 'unused-variable', 'ui/view.js'));
  assert.ok(issue(m, 'undefined', 'ui/view.js')?.message.includes('undefinedThing'));
  assert.equal(m.files.find((f) => f.path === 'auth.js').purpose.text, 'Signing in.');
  assert.equal(m.files.find((f) => f.path === 'auth.test.js').kind, 'test');
  assert.ok(m.files.find((f) => f.path === 'main.js').entry);
  // Status and incremental re-analysis: only the changed file is parsed again.
  assert.equal((await srv.call('GET', `/api/intel/${encodeURIComponent('Shop JS')}/status`, undefined, H)).upToDate, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await srv.call('PUT', `/api/projects/${encodeURIComponent('Shop JS')}/file`, { path: 'ui/view.js', content: 'export function render() { return document.title; }\n' }, H)).status, 'ok');
  const st = await srv.call('GET', `/api/intel/${encodeURIComponent('Shop JS')}/status`, undefined, H);
  assert.equal(st.upToDate, false); assert.deepEqual(st.changed.map((c) => c.path), ['ui/view.js']);
  const m2 = await analyse('Shop JS', 'js');
  assert.equal(m2.reparsed, 1);
  assert.ok(!issue(m2, 'undefined', 'ui/view.js'));
  // Syntax errors do not stop the rest.
  await srv.call('PUT', `/api/projects/${encodeURIComponent('Shop JS')}/file`, { path: 'broken.js', content: 'function oops( {\n  return 1;\n}\nfunction stillSeen() {}\n' }, H);
  const m3 = await analyse('Shop JS', 'js');
  assert.ok(issue(m3, 'syntax', 'broken.js'));
  assert.ok(m3.files.find((f) => f.path === 'broken.js').symbols.some((x) => x.name === 'stillSeen'), 'structure survives a syntax error');
  // Exclusions.
  const m4 = await analyse('Shop JS', 'js', { exclude: ['node_modules', 'ui'] });
  assert.ok(!m4.files.some((f) => f.path.startsWith('ui/')));
});

test('Names that every object already has (constructor, toString) are ordinary names', { skip: !hasClang && 'clang missing' }, async () => {
  const js = [
    { path: 'main.js', content: "import { Cart, toString } from './cart.js';\nconst c = new Cart();\nc.add(2);\nconsole.log(toString(c));\n" },
    { path: 'cart.js', content: 'export class Cart {\n  constructor() { this.items = []; }\n  add(n) { this.items.push(n); }\n}\nexport function toString(c) { return String(c.items); }\nfunction valueOf() { return 1; }\nfunction hasOwnProperty() { return 2; }\n' },
  ];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Names JS', main: 'main.js', files: js }, { 'x-language': 'js' })).status, 'ok');
  const m = await analyse('Names JS', 'js');
  assert.ok(m.files.find((f) => f.path === 'cart.js').symbols.some((s) => s.name === 'constructor'));
  assert.ok(m.calls.some((c) => c.from === 'file:main.js' && c.to === sym(m, 'cart.js', 'toString').id), 'an imported function called toString resolves');
  assert.ok(m.issues.some((x) => x.rule === 'unused-function' && x.message.includes('valueOf')));
  const cpp = [{ path: 'main.cpp', content: 'int toString(int x) { return x + 1; }\nint constructor(int x) { return x * 2; }\nint main() { return toString(constructor(1)); }\n' }];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Names CPP', main: 'main.cpp', files: cpp }, { 'x-language': 'cpp' })).status, 'ok');
  const c = await analyse('Names CPP', 'cpp');
  assert.ok(!c.issues.some((x) => x.rule === 'security'), 'a function called toString is not a security risk');
});

test('Python: symtable facts, relative imports, recursion, security, duplicates', { skip: !hasPy && 'python3 missing' }, async () => {
  const H = { 'x-language': 'python' };
  const body = '    total = 0\n    for x in xs:\n        total += x\n    print(total)\n    return total\n';
  const files = [
    { path: 'app/__init__.py', content: '' },
    { path: 'app/main.py', content: 'import os\nfrom .util import fact, add_all\nfrom . import models\n\nif __name__ == "__main__":\n    print(fact(5), add_all([1]), models.User("a"))\n' },
    { path: 'app/util.py', content: `"""Maths helpers."""\nimport json\n\ndef fact(n):\n    return 1 if n < 2 else n * fact(n - 1)\n\ndef add_all(xs):\n${body}\ndef add_all_again(xs):\n${body}\ndef run(cmd):\n    unused = 1\n    return eval(cmd) + missing_name\n` },
    { path: 'app/models.py', content: 'class Base:\n    pass\n\nclass User(Base):\n    def __init__(self, name):\n        self.name = name\n    def greet(self):\n        return "hi " + self.name\n' },
  ];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Py App', main: 'app/main.py', files }, H)).status, 'ok');
  const m = await analyse('Py App', 'python');
  assert.equal(m.capabilities.python.level, 'full');
  assert.ok(m.edges.some((e) => e.from === 'app/main.py' && e.to === 'app/util.py'));
  assert.ok(m.edges.some((e) => e.from === 'app/main.py' && e.to === 'app/models.py'), 'from . import models');
  assert.ok(m.externals.some((x) => x.name === 'os' && x.kind === 'std'));
  assert.equal(sym(m, 'app/util.py', 'fact').recursive, 'direct');
  assert.ok(m.calls.some((c) => c.to === sym(m, 'app/util.py', 'fact').id && c.from === 'file:app/main.py'));
  assert.ok(m.calls.some((c) => c.to === sym(m, 'app/models.py', 'User').id && c.kind === 'call'), 'models.User(...) through a module import');
  assert.deepEqual(sym(m, 'app/models.py', 'User').bases, ['Base']);
  assert.ok(issue(m, 'security', 'app/util.py'));
  assert.ok(issue(m, 'undefined', 'app/util.py')?.message.includes('missing_name'));
  assert.ok(issue(m, 'unused-import', 'app/util.py')?.message.includes('json'));
  assert.ok(issue(m, 'unused-variable', 'app/util.py'));
  assert.ok(issue(m, 'duplicate', 'app/util.py'));
  assert.equal(m.files.find((f) => f.path === 'app/util.py').purpose.text, 'Maths helpers.');
  assert.ok(m.files.find((f) => f.path === 'app/main.py').entry);
});

test('Java: packages, same-package use, javac diagnostics', { skip: !hasJava && 'javac missing' }, async () => {
  const H = { 'x-language': 'java' };
  const files = [
    { path: 'app/Main.java', content: 'package app;\n\nimport app.util.Stats;\n\npublic class Main {\n    public static void main(String[] args) {\n        Stats s = new Stats();\n        Helper h = new Helper();\n        System.out.println(s.average(new int[]{1, 2}) + h.twice(2));\n    }\n}\n' },
    { path: 'app/Helper.java', content: 'package app;\n\nclass Helper {\n    int twice(int x) { int unused = 3; return x * 2; }\n    private int never() { return 0; }\n}\n' },
    { path: 'app/util/Stats.java', content: 'package app.util;\n\npublic class Stats {\n    public double average(int[] xs) {\n        int sum = 0;\n        for (int x : xs) sum += x;\n        return xs.length == 0 ? 0 : (double) sum / xs.length;\n    }\n}\n' },
  ];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Java App', main: 'app/Main.java', files }, H)).status, 'ok');
  const m = await analyse('Java App', 'java');
  assert.equal(m.capabilities.java.level, 'full', JSON.stringify(m.capabilities));
  assert.ok(m.edges.some((e) => e.from === 'app/Main.java' && e.to === 'app/util/Stats.java' && e.kind === 'import'));
  assert.ok(m.edges.some((e) => e.from === 'app/Main.java' && e.to === 'app/Helper.java' && e.kind === 'uses'), 'same package, no import');
  const avg = sym(m, 'app/util/Stats.java', 'Stats.average');
  assert.ok(m.calls.some((c) => c.to === avg.id && c.confidence === 'confirmed'), 's.average() resolved through the declared type');
  assert.ok(issue(m, 'unused-variable', 'app/Helper.java'));
  assert.ok(m.issues.some((x) => x.rule === 'unused-function' && x.name === 'never'));
  assert.ok(m.files.find((f) => f.path === 'app/Main.java').entry);
  // A real compile error comes from javac.
  await srv.call('PUT', `/api/projects/${encodeURIComponent('Java App')}/file`, { path: 'app/Helper.java', content: 'package app;\n\nclass Helper {\n    int twice(int x) { return y * 2; }\n}\n' }, H);
  const m2 = await analyse('Java App', 'java');
  assert.ok(m2.issues.some((x) => x.rule === 'compile-error' && x.file === 'app/Helper.java' && x.line === 4), JSON.stringify(m2.issues.filter((x) => x.file === 'app/Helper.java')));
});

test('C/C++: includes, call graph across files, compiler warnings, missing headers', { skip: !hasClang && 'clang missing' }, async () => {
  const H = { 'x-language': 'cpp' };
  const files = [
    { path: 'main.cpp', content: '#include <iostream>\n#include "geo/shape.h"\n#include "nothere.h"\n\nint fact(int n) { return n < 2 ? 1 : n * fact(n - 1); }\n\nint main() {\n  int unused = 4;\n  Circle c(2);\n  std::cout << area_of(c) << fact(3) << std::endl;\n  return 0;\n}\n' },
    { path: 'geo/shape.h', content: '#pragma once\nclass Circle { public: double r; Circle(double r) : r(r) {} };\ndouble area_of(const Circle& c);\n' },
    { path: 'geo/shape.cpp', content: '#include "shape.h"\ndouble area_of(const Circle& c) { return 3.14159 * c.r * c.r; }\n' },
  ];
  assert.equal((await srv.call('POST', '/api/projects', { name: 'Geo', main: 'main.cpp', files }, H)).status, 'ok');
  const m = await analyse('Geo', 'cpp');
  assert.equal(m.capabilities.c.level, 'full');
  assert.ok(m.edges.some((e) => e.from === 'main.cpp' && e.to === 'geo/shape.h' && e.kind === 'include'));
  assert.ok(m.edges.some((e) => e.from === 'geo/shape.cpp' && e.to === 'geo/shape.h'));
  assert.ok(issue(m, 'missing-module', 'main.cpp')?.message.includes('nothere.h'));
  const def = m.files.find((f) => f.path === 'geo/shape.cpp').symbols.find((s) => s.name === 'area_of');
  assert.ok(m.calls.some((c) => c.to === def.id && c.file === 'main.cpp'), 'main calls area_of defined in another file');
  assert.equal(sym(m, 'main.cpp', 'fact').recursive, 'direct');
  assert.ok(m.issues.some((x) => x.file === 'main.cpp' && x.source === 'compiler'), 'real compiler diagnostics');
  assert.ok(m.externals.some((x) => x.name === 'iostream' && x.kind === 'std'));
});

test('explain needs an analysis and never runs without one', async () => {
  const H = { 'x-language': 'js' };
  await srv.call('POST', '/api/projects', { name: 'Fresh', main: 'a.js', files: [{ path: 'a.js', content: 'console.log(1)\n' }] }, H);
  const r = await srv.call('POST', `/api/intel/Fresh/explain`, { scope: 'project' }, H);
  assert.equal(r.status, 'error'); assert.match(r.message, /Analyse the project first/);
});
