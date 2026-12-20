import test from 'node:test';
import assert from 'node:assert/strict';
import type { IntelFile, IntelModel } from '../src/services/api';
import { enclosingSymbol, impactOf, indexModel, layoutMap, searchModel } from '../src/utils/intel';

const file = (path: string, symbols: { name: string; kind: string; line: number; endLine: number }[], kind: IntelFile['kind'] = 'source'): IntelFile => ({
  path, lang: 'js', kind, size: 10, lines: 20, entry: false, isMain: false, doc: '', imports: [], exports: [],
  symbols: symbols.map((s) => ({ ...s, qual: s.name, id: `${path}#${s.name}#${s.line}`, scope: 'global' })), parseError: null, structure: 'full', note: '',
  purpose: { text: '', from: 'structure' }, counts: { functions: symbols.length, classes: 0, imports: 0, variables: 0, issues: 0 } });
// auth.js <- login.js <- dashboard.js, and auth.test.js tests auth.
const model: IntelModel = {
  project: 'p', lang: 'js', excludes: [], analyzedAt: '', fingerprint: 'x', folders: [], externals: [], capabilities: {}, problems: [], refIndex: { check: [['login.js', 4]] },
  files: [file('auth.js', [{ name: 'check', kind: 'function', line: 2, endLine: 6 }]), file('login.js', [{ name: 'login', kind: 'function', line: 3, endLine: 8 }]), file('dashboard.js', []), file('auth.test.js', [], 'test')],
  edges: [{ from: 'login.js', to: 'auth.js', kind: 'import', lines: [1], names: ['check'] }, { from: 'dashboard.js', to: 'login.js', kind: 'import', lines: [1], names: ['login'] }, { from: 'auth.test.js', to: 'auth.js', kind: 'import', lines: [1], names: [] }],
  calls: [{ from: 'login.js#login#3', to: 'auth.js#check#2', file: 'login.js', line: 4, kind: 'call', confidence: 'confirmed' }],
  issues: [], stats: { files: 4, sourceFiles: 4, symbols: 2, dependencies: 3, calls: 1, externals: 0, issues: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 } },
};

test('change impact separates confirmed dependents, possible ones and tests', () => {
  const ix = indexModel(model);
  const f = impactOf(model, ix, { file: 'auth.js' });
  assert.deepEqual(f.confirmed.map((x) => x.file).sort(), ['auth.test.js', 'login.js']);
  assert.ok(f.possible.some((x) => x.file === 'dashboard.js'), 'two steps away is only possible');
  assert.ok(f.tests.some((t) => t.file === 'auth.test.js'));
  const s = impactOf(model, ix, { symbol: 'auth.js#check#2' });
  assert.equal(s.confirmed[0].file, 'login.js');
  assert.equal(s.confirmed[0].line, 4);
});

test('change impact of a class constructor does not trip over built-in names', () => {
  const m: IntelModel = { ...model, files: [file('cart.js', [{ name: 'constructor', kind: 'method', line: 2, endLine: 3 }])], edges: [], calls: [], refIndex: {} };
  const r = impactOf(m, indexModel(m), { symbol: 'cart.js#constructor#2' });
  assert.equal(r.confirmed.length + r.possible.length, 0);
});

test('search, enclosing function and map layout use the real model', () => {
  assert.equal(searchModel(model, 'chec', 'functions')[0].symbol, 'auth.js#check#2');
  assert.equal(searchModel(model, 'login', 'files')[0].file, 'login.js');
  assert.equal(enclosingSymbol(model, 'auth.js', 4)?.name, 'check');
  assert.equal(enclosingSymbol(model, 'auth.js', 15), null);
  const lay = layoutMap(model, { collapsed: new Set(), expanded: new Set(['auth.js']), visible: null, offsets: {}, allFiles: false });
  assert.equal(lay.nodes.filter((n) => n.kind === 'file').length, 4);
  assert.equal(lay.nodes.find((n) => n.id === 'auth.js')?.rows?.length, 1, 'expanded file lists its function');
});
