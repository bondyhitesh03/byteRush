// Starts one debug session in-process (no HTTP) and prints every state change. Usage: node test/debug-one.mjs <lang>
import { startSession, waitFor } from '../../services/debug/manager.js';
const lang = process.argv[2] || 'java';
const CODE = {
  java: ['Main.java', 7, 'import java.util.*;\npublic class Main {\n    static int total(int[] xs) {\n        int s = 0;\n        for (int x : xs) {\n            s += x;\n            s += 0;\n        }\n        return s;\n    }\n    public static void main(String[] a) {\n        Scanner sc = new Scanner(System.in);\n        int[] nums = new int[3];\n        for (int i = 0; i < 3; i++) nums[i] = sc.nextInt();\n        System.out.println("sum " + total(nums));\n    }\n}\n'],
  cpp: ['main.cpp', 7, '#include <iostream>\n#include <vector>\nusing namespace std;\nint total(const vector<int>& xs) {\n    int s = 0;\n    for (int x : xs) {\n        s += x;\n    }\n    return s;\n}\nint main() {\n    vector<int> nums(3);\n    for (auto& v : nums) cin >> v;\n    cout << "sum " << total(nums) << endl;\n    return 0;\n}\n'],
};
const [file, line, code] = CODE[lang];
const r = await startSession({ owner: 'local', lang, code, stdin: '3 4 5\n', breakpoints: { [file]: [line] } });
if (!r.session) { console.log(JSON.stringify(r).slice(0, 800)); process.exit(1); }
const s = r.session;
let v = -1;
for (let i = 0; i < 8; i++) {
  await waitFor(s, v, 5000);
  v = s.version;
  console.log(s.status, JSON.stringify(s.paused ?? '').slice(0, 160), JSON.stringify(s.output).slice(0, 300), s.message);
  if (s.status === 'paused') { s.send('continue'); s.setRunning(); }
  if (s.status === 'exited' || s.status === 'error') break;
}
s.kill();
process.exit(0);
