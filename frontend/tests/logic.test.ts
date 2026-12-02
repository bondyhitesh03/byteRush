import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyError } from '../src/utils/errorKinds';
import { ALGOS, parseCode } from '../src/utils/visualiser';
import { makeZip, readZip } from '../src/utils/zip';
import { diffStats } from '../src/components/DiffView';
import { CHALLENGES } from '../src/data/challenges';
import { ROADMAPS } from '../src/data/roadmaps';
import { dailyChallenge, dailyStreak, recordDaily, srsAdd, srsDue, srsLoad, srsRate, weakTopics, recordTopicAttempt } from '../src/utils/learning';
import { addDays, todayKey } from '../src/utils/dates';
import { readClientState, writeClientState } from '../src/utils/clientSync';

test('error classification: syntax, compile, runtime with line, crash, time limit', () => {
  assert.equal(classifyError({ status: 'compile_error', errors: [{ line: 3, message: "';' expected" }], stderr: '' })?.kind, 'Syntax error');
  assert.equal(classifyError({ status: 'compile_error', errors: [{ line: 4, message: 'cannot find symbol' }], stderr: '' })?.kind, 'Compile error');
  const j = classifyError({ status: 'runtime_error', stderr: 'Exception in thread "main" java.lang.ArrayIndexOutOfBoundsException: Index 5 out of bounds\n\tat Main.main(Main.java:7)' });
  assert.equal(j?.name, 'ArrayIndexOutOfBoundsException'); assert.equal(j?.line, 7); assert.match(j?.concept ?? '', /length − 1/);
  const p = classifyError({ status: 'runtime_error', stderr: 'Traceback...\nZeroDivisionError: division by zero', errors: [{ line: 2, message: 'ZeroDivisionError' }] });
  assert.equal(p?.name, 'ZeroDivisionError'); assert.equal(p?.line, 2);
  assert.equal(classifyError({ status: 'runtime_error', stderr: 'Program crashed: segmentation fault (the program touched memory).' })?.kind, 'Crash');
  assert.equal(classifyError({ status: 'timeout', stderr: '' })?.kind, 'Time limit');
  assert.equal(classifyError({ status: 'ok' }), null);
});

test('visualiser: every sort really sorts, searches find the target, code labels exist', () => {
  const input = [38, 27, 43, 3, 9, 82, 10, 3];
  for (const id of ['bubble', 'selection', 'insertion', 'merge', 'quick']) {
    const f = ALGOS.find((a) => a.id === id)!.gen(input, 0);
    assert.deepEqual(f[f.length - 1].array, [...input].sort((a, b) => a - b), id);
  }
  const bin = ALGOS.find((a) => a.id === 'binary')!.gen(input, 43);
  assert.equal(bin[bin.length - 1].label, 'found');
  const lin = ALGOS.find((a) => a.id === 'linear')!.gen(input, 99);
  assert.equal(lin[lin.length - 1].label, 'none');
  const bst = ALGOS.find((a) => a.id === 'bst')!.gen([5, 2, 8, 1, 9], 0);
  assert.deepEqual(bst[bst.length - 1].tree?.out, [1, 2, 5, 8, 9]);
  const q = ALGOS.find((a) => a.id === 'queens')!.gen([], 4);
  assert.equal(q[q.length - 1].board?.queens.length, 4);
  for (const a of ALGOS) for (const lang of ['python', 'java', 'c'] as const) {
    const { lines } = parseCode(a.code[lang]);
    assert.ok(Object.keys(lines).length >= 1, `${a.id} ${lang} has labelled lines`);
    assert.doesNotMatch(parseCode(a.code[lang]).text, /@\w+\s*$/m, 'labels are stripped');
  }
});

test('zip: what makeZip writes, readZip reads back', async () => {
  const files = [{ name: 'p/main.py', content: 'print("hi")\n' }, { name: 'p/lib/ü.txt', content: 'unicode ✓' }];
  const z = makeZip(files);
  const back = await readZip(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
  assert.deepEqual(back.map((e) => [e.name, new TextDecoder().decode(e.data)]), files.map((f) => [f.name, f.content]));
});

test('diff stats count added and removed lines', () => {
  assert.deepEqual(diffStats('a\nb\nc', 'a\nc\nd'), { added: 1, removed: 1 });
  assert.deepEqual(diffStats('x', 'x'), { added: 0, removed: 0 });
});

test('built-in problems and roadmaps are consistent', () => {
  assert.ok(CHALLENGES.length >= 30);
  for (const c of CHALLENGES) { assert.ok(c.tests.length >= 4, c.id); assert.ok(c.examples <= c.tests.length); }
  const ids = new Set(CHALLENGES.map((c) => c.id)); const algos = new Set(ALGOS.map((a) => a.id));
  for (const r of ROADMAPS) for (const s of r.steps) {
    if (s.practice) assert.ok(ids.has(s.practice), `${r.id}/${s.id} → ${s.practice}`);
    if (s.visual) assert.ok(algos.has(s.visual), `${r.id}/${s.id} → ${s.visual}`);
  }
});

test('daily challenge: same problem all day, streak counts consecutive solved days', () => {
  const today = todayKey();
  assert.equal(dailyChallenge(today).id, dailyChallenge(today).id);
  recordDaily(addDays(today, -2), { id: 'x', lang: 'java', solved: true, seconds: 1, at: '' });
  recordDaily(addDays(today, -1), { id: 'x', lang: 'java', solved: true, seconds: 1, at: '' });
  assert.equal(dailyStreak(today).streak, 2);
  recordDaily(today, { id: 'x', lang: 'java', solved: true, seconds: 1, at: '' });
  assert.deepEqual([dailyStreak(today).streak, dailyStreak(today).solvedToday], [3, true]);
  recordDaily(today, { id: 'x', lang: 'java', solved: false, seconds: 1, at: '' }); // a later failed try never "unsolves" the day
  assert.equal(dailyStreak(today).solvedToday, true);
});

test('spaced repetition: 1, 3, 7, 14 days; Easy advances, Difficult repeats, Needs revision resets', () => {
  const today = todayKey();
  srsAdd('java', 'n1', 'Q1');
  assert.equal(srsLoad('java').n1.due, addDays(today, 1));
  assert.equal(srsDue('java', addDays(today, 1)).length, 1);
  assert.equal(srsRate('java', 'n1', 'easy')?.due, addDays(today, 3));
  assert.equal(srsRate('java', 'n1', 'difficult')?.due, addDays(today, 3));
  assert.equal(srsRate('java', 'n1', 'easy')?.due, addDays(today, 7));
  assert.equal(srsRate('java', 'n1', 'again')?.due, addDays(today, 1));
  srsRate('java', 'n1', 'easy'); srsRate('java', 'n1', 'easy'); srsRate('java', 'n1', 'easy');
  assert.equal(srsRate('java', 'n1', 'easy')?.mastered, true);
});

test('weak topics need real attempts', () => {
  assert.equal(weakTopics('python').graded, 0);
  for (let i = 0; i < 2; i++) recordTopicAttempt({ at: '', topics: ['loops'], passed: 1, total: 6, source: 'topic', lang: 'python' });
  recordTopicAttempt({ at: '', topics: ['strings'], passed: 6, total: 6, source: 'topic', lang: 'python' });
  const w = weakTopics('python');
  assert.deepEqual(w.weak.map((s) => s.topic), ['loops']);
  assert.ok(!w.untried.includes('strings'));
});

test('browser-state copy never includes the AI key', () => {
  localStorage.setItem('algocoach-gemini-key', 'secret'); localStorage.setItem('algocoach-progress', '{"xp":1}'); localStorage.setItem('unrelated', 'x');
  const s = readClientState();
  assert.equal(s['algocoach-gemini-key'], undefined); assert.equal(s.unrelated, undefined); assert.equal(s['algocoach-progress'], '{"xp":1}');
  localStorage.removeItem('algocoach-progress');
  assert.equal(writeClientState({ 'algocoach-progress': '{"xp":9}', 'algocoach-gemini-key': 'evil' }, false), 1);
  assert.equal(localStorage.getItem('algocoach-gemini-key'), 'secret');
});
