// Records a dry-run table with the real debugger and prints it. Usage: node test/dryrun-one.mjs <python|js|java|c|cpp>
import { recordTrace } from '../../services/debug/manager.js';
const lang = process.argv[2] || 'python';
const CODE = {
  python: 'def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\nx = int(input())\nprint(fact(x))\n',
  js: 'function fact(n) {\n  if (n <= 1) return 1;\n  return n * fact(n - 1);\n}\nconst arr = [1, 2];\nconst x = Number(input());\nconsole.log(fact(x), arr);\n',
  java: 'import java.util.*;\npublic class Main {\n    static int fact(int n) {\n        if (n <= 1) return 1;\n        return n * fact(n - 1);\n    }\n    public static void main(String[] a) {\n        int x = new Scanner(System.in).nextInt();\n        System.out.println(fact(x));\n    }\n}\n',
  c: '#include <stdio.h>\nint fact(int n) {\n    if (n <= 1) return 1;\n    return n * fact(n - 1);\n}\nint main(void) {\n    int x;\n    scanf("%d", &x);\n    printf("%d\\n", fact(x));\n    return 0;\n}\n',
  cpp: '#include <iostream>\nint fact(int n) {\n    if (n <= 1) return 1;\n    return n * fact(n - 1);\n}\nint main() {\n    int x;\n    std::cin >> x;\n    std::cout << fact(x) << std::endl;\n    return 0;\n}\n',
};
const t0 = Date.now();
const r = await recordTrace({ owner: 'local', lang, code: CODE[lang], stdin: '3\n', maxSteps: 60 });
if (!r.trace) { console.log(JSON.stringify(r).slice(0, 600)); process.exit(1); }
for (const s of r.trace.steps) console.log(String(s.n).padStart(3), `${s.fn}`.padEnd(8), `L${s.line}`.padEnd(4), ' '.repeat(Math.max(0, s.depth - 1) * 2) + s.code.padEnd(36).slice(0, 36), JSON.stringify(s.vars).slice(0, 70), s.output ? `OUT ${JSON.stringify(s.output)}` : '');
console.log(`steps=${r.trace.steps.length} truncated=${r.trace.truncated} exit=${r.trace.exitCode} ${Date.now() - t0}ms output=${JSON.stringify(r.trace.output)}`);
process.exit(0);
