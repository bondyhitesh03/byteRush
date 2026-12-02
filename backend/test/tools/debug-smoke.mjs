// Drives the real debugger through the HTTP API for every language: start with a breakpoint, inspect variables, step,
// expand an array, continue to the end. Run against a local ByteRush server: node test/debug-smoke.mjs http://localhost:3055
const BASE = process.argv[2] || 'http://localhost:3055';
const H = { 'content-type': 'application/json' };
const j = async (method, path, body) => (await fetch(BASE + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined })).json();

const PROGRAMS = {
  python: { file: 'main.py', bp: 4, code: 'def total(xs):\n    s = 0\n    for x in xs:\n        s += x\n    return s\n\nnums = [int(t) for t in input().split()]\nprint("sum", total(nums))\n' },
  js: { file: 'main.js', bp: 4, code: 'function total(xs) {\n  let s = 0;\n  for (const x of xs) {\n    s += x;\n  }\n  return s;\n}\nconst nums = input().split(" ").map(Number);\nconsole.log("sum", total(nums));\n' },
  java: { file: 'Main.java', bp: 7, code: 'import java.util.*;\npublic class Main {\n    static int total(int[] xs) {\n        int s = 0;\n        for (int x : xs) {\n            s += x;\n            s += 0;\n        }\n        return s;\n    }\n    public static void main(String[] a) {\n        Scanner sc = new Scanner(System.in);\n        int[] nums = new int[3];\n        for (int i = 0; i < 3; i++) nums[i] = sc.nextInt();\n        System.out.println("sum " + total(nums));\n    }\n}\n' },
  c: { file: 'main.c', bp: 6, code: '#include <stdio.h>\nint total(int *xs, int n) {\n    int s = 0;\n    for (int i = 0; i < n; i++) {\n        s += xs[i];\n        s += 0;\n    }\n    return s;\n}\nint main(void) {\n    int nums[3];\n    for (int i = 0; i < 3; i++) scanf("%d", &nums[i]);\n    printf("sum %d\\n", total(nums, 3));\n    return 0;\n}\n' },
  cpp: { file: 'main.cpp', bp: 7, code: '#include <iostream>\n#include <vector>\nusing namespace std;\nint total(const vector<int>& xs) {\n    int s = 0;\n    for (int x : xs) {\n        s += x;\n    }\n    return s;\n}\nint main() {\n    vector<int> nums(3);\n    for (auto& v : nums) cin >> v;\n    cout << "sum " << total(nums) << endl;\n    return 0;\n}\n' },
};

async function until(id, pred, from) {
  let st = from;
  for (let i = 0; i < 40; i++) {
    const r = await j('GET', `/api/debug/${id}?v=${st.version}&out=${st.outputEnd ?? 0}`);
    if (r.status !== 'ok') throw new Error(r.message);
    r.state.fullOutput = (st.fullOutput ?? st.output ?? '') + r.state.output;
    st = r.state;
    if (pred(st)) return st;
  }
  throw new Error(`timed out in state ${st.status}`);
}

let failed = 0;
for (const [lang, p] of Object.entries(process.argv[3] ? { [process.argv[3]]: PROGRAMS[process.argv[3]] } : PROGRAMS)) {
  const t0 = Date.now();
  try {
    const r = await j('POST', '/api/debug', { language: lang, code: p.code, stdin: '3 4 5\n', breakpoints: { [p.file]: [p.bp] } });
    if (r.status !== 'ok') throw new Error(r.message || JSON.stringify(r));
    if (r.compile) throw new Error('compile error: ' + r.compile.stderr);
    let st = await until(r.state.id, (s) => s.status === 'paused' || s.status === 'exited' || s.status === 'error', r.state);
    if (st.status !== 'paused') throw new Error(`expected a pause, got ${st.status}: ${st.message} ${st.output}`);
    const loc = `${st.paused.file}:${st.paused.line}`;
    const vars = st.paused.scopes.flatMap((sc) => sc.vars.map((v) => `${v.name}=${v.value}`));
    const frames = st.paused.frames.map((f) => f.name).join(' < ');
    // expand the first expandable variable (in a caller frame if needed)
    let expanded = '';
    const scopes1 = (await j('GET', `/api/debug/${st.id}/scopes?frame=1`)).scopes ?? [];
    const withRef = [...st.paused.scopes, ...scopes1].flatMap((sc) => sc.vars).find((v) => v.ref);
    if (withRef) { const vr = await j('GET', `/api/debug/${st.id}/vars?ref=${withRef.ref}`); expanded = `${withRef.name} -> ${(vr.vars ?? []).slice(0, 4).map((v) => `${v.name}=${v.value}`).join(', ')}`; }
    await j('POST', `/api/debug/${st.id}/cmd`, { op: 'next' });
    st = await until(st.id, (s) => s.status !== 'running', st);
    const afterStep = st.paused ? `${st.paused.line}` : st.status;
    await j('POST', `/api/debug/${st.id}/cmd`, { op: 'breakpoints', file: p.file, lines: [] });
    await j('POST', `/api/debug/${st.id}/cmd`, { op: 'continue' });
    st = await until(st.id, (s) => s.status === 'exited' || s.status === 'error', st);
    st.output = st.fullOutput;
    const ok = /sum 12/.test(st.output);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${lang.padEnd(6)} paused at ${loc} [${frames}] vars: ${vars.slice(0, 5).join(' ')} | step -> ${afterStep} | ${expanded} | exit ${st.exitCode} | out ${JSON.stringify(st.output.trim())} | ${Date.now() - t0} ms`);
  } catch (e) { failed++; console.log(`FAIL ${lang}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
