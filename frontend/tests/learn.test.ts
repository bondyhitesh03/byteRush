import test from 'node:test';
import assert from 'node:assert/strict';
import { ALGOS } from '../src/utils/visualiser';
import { quizAt, quizPlan, recordLesson, loadLearn, starsFor } from '../src/utils/learnQuiz';

const VALUES = [38, 27, 43, 3, 9, 82, 10];
const run = (id: string, target = 43) => { const a = ALGOS.find((x) => x.id === id)!; return a.gen(VALUES, a.input === 'number' ? 4 : target); };

test('predict mode: every algorithm with decisions gets well-formed questions', () => {
  for (const a of ALGOS) {
    const frames = run(a.id);
    const plan = quizPlan(a.id, frames, 43);
    assert.ok(plan.length <= 7, a.id);
    if (a.id !== 'linked') assert.ok(plan.length > 0, `${a.id} should ask something`);
    for (const i of plan) {
      const q = quizAt(a.id, frames, i, 43)!;
      assert.ok(q.options.length >= 2, a.id);
      assert.ok(q.answer >= 0 && q.answer < q.options.length, `${a.id} answer in range`);
      assert.ok(q.prompt && q.why, a.id);
    }
  }
});

test('predict mode: answers come from what really happens next', () => {
  const frames = run('bubble');
  for (let i = 0; i < frames.length - 1; i++) {
    const q = quizAt('bubble', frames, i, 0);
    if (q) assert.equal(q.answer === 0, frames[i + 1].label === 'swap');
  }
  const b = run('binary', 9);
  const i = b.findIndex((f) => f.label === 'mid');
  const q = quizAt('binary', b, i, 9)!;
  assert.equal(q.options[q.answer], b[i + 1].label === 'found' ? 'Found it' : b[i + 1].label === 'left' ? 'Search the left half' : 'Search the right half');
  const s = run('stack');
  const k = s.findIndex((f, n) => s[n + 1]?.label === 'pop');
  assert.equal(quizAt('stack', s, k, 0)!.options[0], String(VALUES[VALUES.length - 1])); // last in, first out
});

test('stars and the learning log', () => {
  assert.equal(starsFor(0, 0), 3); assert.equal(starsFor(5, 5), 3); assert.equal(starsFor(5, 7), 2); assert.equal(starsFor(1, 7), 1);
  const first = recordLesson('bubble', 2, 4, '2026-01-01');
  assert.equal(first.improved, true);
  const again = recordLesson('bubble', 1, 2, '2026-01-01');
  assert.equal(again.improved, false);
  const log = loadLearn();
  assert.equal(log.stars.bubble, 2); assert.equal(log.bestCombo, 4); assert.equal(log.days['2026-01-01'], 2);
});
