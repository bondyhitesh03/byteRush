// The real debugger in every language whose tools are installed: breakpoint, variables, step, continue, output;
// and the dry-run table recorded by it.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

let srv; let support;
before(async () => { srv = await startServer(); support = (await srv.call('GET', '/api/debug/support')).support; });
after(async () => { await srv.stop(); });

const PROGRAMS = {
  python: { file: 'main.py', bp: 4, code: 'def total(xs):\n    s = 0\n    for x in xs:\n        s += x\n    return s\n\nnums = [int(t) for t in input().split()]\nprint("sum", total(nums))\n' },
  js: { file: 'main.js', bp: 4, code: 'function total(xs) {\n  let s = 0;\n  for (const x of xs) {\n    s += x;\n  }\n  return s;\n}\nconst nums = input().split(" ").map(Number);\nconsole.log("sum", total(nums));\n' },
  java: { file: 'Main.java', bp: 7, code: 'import java.util.*;\npublic class Main {\n    static int total(int[] xs) {\n        int s = 0;\n        for (int x : xs) {\n            s += x;\n            s += 0;\n        }\n        return s;\n    }\n    public static void main(String[] a) {\n        Scanner sc = new Scanner(System.in);\n        int[] nums = new int[3];\n        for (int i = 0; i < 3; i++) nums[i] = sc.nextInt();\n        System.out.println("sum " + total(nums));\n    }\n}\n' },
  c: { file: 'main.c', bp: 6, code: '#include <stdio.h>\nint total(int *xs, int n) {\n    int s = 0;\n    for (int i = 0; i < n; i++) {\n        s += xs[i];\n        s += 0;\n    }\n    return s;\n}\nint main(void) {\n    int nums[3];\n    for (int i = 0; i < 3; i++) scanf("%d", &nums[i]);\n    printf("sum %d\\n", total(nums, 3));\n    return 0;\n}\n' },
  cpp: { file: 'main.cpp', bp: 7, code: '#include <iostream>\n#include <vector>\nusing namespace std;\nint total(const vector<int>& xs) {\n    int s = 0;\n    for (int x : xs) {\n        s += x;\n    }\n    return s;\n}\nint main() {\n    vector<int> nums(3);\n    for (auto& v : nums) cin >> v;\n    cout << "sum " << total(nums) << endl;\n    return 0;\n}\n' },
};

async function until(id, from, pred) {
  let st = from; let out = from.all ?? from.output;
  for (let i = 0; i < 60; i++) {
    const r = await srv.call('GET', `/api/debug/${id}?v=${st.version}&out=${st.outputEnd}`);
    assert.equal(r.status, 'ok', r.message);
    out += r.state.output; st = { ...r.state, all: out };
    if (pred(st)) return st;
  }
  throw new Error(`no progress, still ${st.status}`);
}

for (const [lang, p] of Object.entries(PROGRAMS)) {
  test(`${lang}: breakpoint, variables, step, continue`, { timeout: 60_000 }, async (t) => {
    if (!support[lang]) { t.skip(`no ${lang} debugger here`); return; }
    const r = await srv.call('POST', '/api/debug', { language: lang, code: p.code, stdin: '3 4 5\n', breakpoints: { [p.file]: [p.bp] } });
    assert.equal(r.status, 'ok', r.message); assert.ok(!r.compile, JSON.stringify(r.compile));
    let st = await until(r.state.id, r.state, (s) => ['paused', 'exited', 'error'].includes(s.status));
    assert.equal(st.status, 'paused', st.message);
    assert.equal(st.paused.line, p.bp);
    assert.ok(st.paused.frames.length >= 2, 'call stack has the caller');
    assert.match(st.paused.frames[0].name, /total/);
    const names = st.paused.scopes.flatMap((s) => s.vars.map((v) => v.name));
    assert.ok(names.includes('s'), `variables: ${names}`);
    await srv.call('POST', `/api/debug/${st.id}/cmd`, { op: 'next' });
    st = await until(st.id, st, (s) => s.status !== 'running');
    assert.equal(st.status, 'paused');
    await srv.call('POST', `/api/debug/${st.id}/cmd`, { op: 'breakpoints', file: p.file, lines: [] });
    await srv.call('POST', `/api/debug/${st.id}/cmd`, { op: 'continue' });
    st = await until(st.id, st, (s) => s.status === 'exited' || s.status === 'error');
    assert.match(st.all, /sum 12/);
  });
}

test('dry-run table follows a recursive function', { timeout: 60_000 }, async (t) => {
  if (!support.python) { t.skip('no python'); return; }
  const r = await srv.call('POST', '/api/debug/record', { language: 'python', code: 'def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\nprint(fact(3))\n', stdin: '' });
  assert.equal(r.status, 'ok', r.message);
  const depths = r.trace.steps.map((s) => s.depth);
  assert.ok(Math.max(...depths) >= 4, `recursion depth seen: ${depths}`);
  assert.ok(r.trace.steps.some((s) => s.vars.n === '1'));
  assert.equal(r.trace.output.trim(), '6');
});

test('compile errors come back instead of a session', { timeout: 30_000 }, async (t) => {
  if (!support.c) { t.skip('no C debugger'); return; }
  const r = await srv.call('POST', '/api/debug', { language: 'c', code: 'int main(void) { return 0 }', stdin: '', breakpoints: {} });
  assert.equal(r.compile.status, 'compile_error');
});
