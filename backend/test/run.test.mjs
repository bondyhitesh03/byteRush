// Running code in every language: output and input, compile errors with lines, runtime errors, time limit, Stop,
// and projects with several files. Languages whose tools are missing on this computer are skipped.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startServer } from './helpers.mjs';

const has = (cmd, args = ['--version']) => { try { return spawnSync(cmd, args, { stdio: 'ignore', timeout: 8000 }).status === 0; } catch { return false; } };
const TOOLS = { java: has('javac', ['-version']), python: has('python3'), c: has('gcc'), cpp: has('g++'), js: true };
let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });
const run = (body) => srv.call('POST', '/api/run', body);

const PROGRAMS = {
  java: { ok: 'import java.util.*;\npublic class Main {\n    public static void main(String[] a) {\n        Scanner s = new Scanner(System.in);\n        int n = s.nextInt();\n        System.out.println(n * 2);\n    }\n}\n', compile: 'public class Main {\n    public static void main(String[] a) {\n        int x = 5\n    }\n}\n', crash: 'public class Main {\n    public static void main(String[] a) {\n        int[] x = new int[2];\n        System.out.println(x[5]);\n    }\n}\n', loop: 'public class Main { public static void main(String[] a) { while (true) {} } }' },
  python: { ok: 'n = int(input())\nprint(n * 2)\n', compile: 'def f(:\n    pass\n', crash: 'x = [1]\nprint(x[3])\n', loop: 'while True:\n    pass\n' },
  c: { ok: '#include <stdio.h>\nint main(void) {\n    int n;\n    scanf("%d", &n);\n    printf("%d\\n", n * 2);\n    return 0;\n}\n', compile: '#include <stdio.h>\nint main(void) {\n    int x = 5\n    return 0;\n}\n', crash: '#include <stdio.h>\nint main(void) {\n    int * volatile p = 0;\n    printf("%d", *p);\n    return 0;\n}\n', loop: 'int main(void) { volatile int x = 0; for (;;) x++; }' },
  cpp: { ok: '#include <iostream>\nint main() {\n    int n;\n    std::cin >> n;\n    std::cout << n * 2 << std::endl;\n    return 0;\n}\n', compile: '#include <iostream>\nint main() {\n    int x = 5\n    return 0;\n}\n', crash: '#include <iostream>\nint main() {\n    int * volatile p = nullptr;\n    std::cout << *p;\n}\n', loop: 'int main() { volatile int x = 0; for (;;) x++; }' },
  js: { ok: 'const n = Number(input());\nconsole.log(n * 2);\n', compile: 'const x = ;\n', crash: 'null.foo;\n', loop: 'while (true) {}\n' },
};

for (const [lang, p] of Object.entries(PROGRAMS)) {
  test(`${lang}: input and output`, { skip: !TOOLS[lang] && 'tool missing' }, async () => {
    const r = await run({ language: lang, code: p.ok, stdin: '21\n' });
    assert.equal(r.status, 'ok', JSON.stringify(r));
    assert.equal(r.stdout.trim(), '42');
  });
  test(`${lang}: compile error points at the right line`, { skip: !TOOLS[lang] && 'tool missing' }, async () => {
    const r = await run({ language: lang, code: p.compile });
    assert.equal(r.status, 'compile_error', JSON.stringify(r));
    assert.ok(r.errors.length >= 1, 'has parsed errors');
    assert.ok([1, 2, 3, 4].includes(r.errors[0].line), `line ${r.errors[0].line}`);
    assert.doesNotMatch(r.stderr, /\/var\/folders|byterush-[a-z0-9]{6}/i, 'no temp folder paths in messages');
  });
  test(`${lang}: runtime error`, { skip: !TOOLS[lang] && 'tool missing' }, async () => {
    const r = await run({ language: lang, code: p.crash });
    assert.equal(r.status, 'runtime_error', JSON.stringify(r));
    assert.doesNotMatch(r.stderr, /\/private|\/var\/folders|byterush-[a-z0-9]{6}/i, 'no temp folder paths in tracebacks');
  });
  test(`${lang}: infinite loop hits the time limit`, { skip: !TOOLS[lang] && 'tool missing' }, async () => {
    const t0 = Date.now();
    const r = await run({ language: lang, code: p.loop, timeLimit: 1 });
    assert.equal(r.status, 'timeout', JSON.stringify(r));
    assert.ok(Date.now() - t0 < 9000);
  });
}

test('Stop ends a running program at once', { skip: !TOOLS.python && 'python missing' }, async () => {
  const runId = `stop-test-${Date.now()}`;
  const pending = run({ language: 'python', code: 'import time\nprint("go", flush=True)\ntime.sleep(30)\n', runId, timeLimit: 30 });
  await new Promise((r) => setTimeout(r, 800));
  const s = await srv.call('POST', '/api/run/stop', { runId });
  assert.equal(s.stopped, true);
  const r = await pending;
  assert.equal(r.status, 'cancelled');
});

test('C project with a header and two source files', { skip: !TOOLS.c && 'gcc missing' }, async () => {
  const r = await run({ language: 'c', entry: 'main.c', files: [
    { path: 'main.c', content: '#include <stdio.h>\n#include "lib/util.h"\nint main(void) { printf("%d\\n", twice(21)); return 0; }\n' },
    { path: 'lib/util.h', content: 'int twice(int x);\n' }, { path: 'lib/util.c', content: '#include "util.h"\nint twice(int x) { return 2 * x; }\n' }] });
  assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.stdout.trim(), '42');
});
test('Java project with packages; compile errors name the file', { skip: !TOOLS.java && 'javac missing' }, async () => {
  const files = [{ path: 'app/Main.java', content: 'package app;\nimport app.util.Calc;\npublic class Main { public static void main(String[] a) { System.out.println(Calc.add(40, 2)); } }\n' },
    { path: 'app/util/Calc.java', content: 'package app.util;\npublic class Calc { public static int add(int a, int b) { return a + b; } }\n' }];
  const ok = await run({ language: 'java', entry: 'app/Main.java', files });
  assert.equal(ok.status, 'ok', JSON.stringify(ok)); assert.equal(ok.stdout.trim(), '42');
  files[1].content = files[1].content.replace('a + b;', 'a + b');
  const bad = await run({ language: 'java', entry: 'app/Main.java', files });
  assert.equal(bad.status, 'compile_error'); assert.equal(bad.errors[0].file, 'app/util/Calc.java'); assert.equal(bad.errors[0].line, 2);
});
test('Python and JavaScript projects import their own modules', async (t) => {
  if (TOOLS.python) {
    const r = await run({ language: 'python', entry: 'main.py', stdin: 'ada', files: [{ path: 'main.py', content: 'from helper import greet\nprint(greet(input()))\n' }, { path: 'helper.py', content: 'def greet(n):\n    return "hi " + n\n' }] });
    assert.equal(r.stdout.trim(), 'hi ada', JSON.stringify(r));
  } else t.diagnostic('python skipped');
  const j = await run({ language: 'js', entry: 'main.js', stdin: '7', files: [{ path: 'main.js', content: 'const { sq } = require("./lib.js");\nconsole.log(sq(Number(input())));\n' }, { path: 'lib.js', content: 'module.exports = { sq: (x) => x * x };\n' }] });
  assert.equal(j.stdout.trim(), '49', JSON.stringify(j));
});
test('Project file paths cannot escape the project', async () => {
  const r = await run({ language: 'python', entry: 'main.py', files: [{ path: '../evil.py', content: 'print(1)' }, { path: 'main.py', content: 'print(1)' }] });
  assert.equal(r.status, 'error'); assert.match(r.message, /not a valid file name/);
});
test('Many test inputs, one compile (/api/run/cases)', { skip: !TOOLS.cpp && 'g++ missing' }, async () => {
  const r = await srv.call('POST', '/api/run/cases', { language: 'cpp', code: PROGRAMS.cpp.ok, inputs: ['1', '2', '50'] });
  assert.equal(r.status, 'ok'); assert.deepEqual(r.results.map((x) => x.stdout.trim()), ['2', '4', '100']);
});
