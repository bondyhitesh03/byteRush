// "Predict the next move" for the algorithm visualiser. While an algorithm plays, it pauses at a few decision points and
// asks what happens next. The answer always comes from the frames themselves (the frame after the question), so it is
// right for whatever values the learner typed. Also: stars per algorithm, and a small learning log kept on this device.
import type { Frame } from './visualiser';
import { getPref, setPref } from './prefs';
import { todayKey } from './dates';

export interface Quiz { prompt: string; options: string[]; answer: number; why: string }

const val = (f: Frame, i: number | undefined) => (i === undefined || !f.array ? undefined : f.array[i]);
const markAt = (f: Frame, m: string) => Number(Object.entries(f.marks ?? {}).find(([, v]) => v === m)?.[0]);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

// The question to ask while frame i is on screen (about frame i + 1), or null when frame i is not a decision point.
export function quizAt(algo: string, frames: Frame[], i: number, target: number): Quiz | null {
  const f = frames[i]; const next = frames[i + 1];
  if (!f || !next) return null;
  const why = next.note;
  switch (algo) {
    case 'bubble': {
      if (f.label !== 'cmp') return null;
      const j = f.ptrs?.j; const x = val(f, j); const y = val(f, j === undefined ? undefined : j + 1);
      if (x === undefined || y === undefined) return null;
      return { prompt: `Compare ${x} and ${y}. What happens?`, options: ['Swap them', 'Leave them'], answer: next.label === 'swap' ? 0 : 1, why: next.label === 'swap' ? why : `${x} ≤ ${y}: they are already in order, so nothing moves.` };
    }
    case 'selection': {
      if (f.label !== 'cmp') return null;
      const x = val(f, f.ptrs?.j); const m = val(f, f.ptrs?.min);
      if (x === undefined || m === undefined) return null;
      return { prompt: `Is ${x} smaller than the current minimum ${m}?`, options: ['Yes: new minimum', 'No: keep the minimum'], answer: next.label === 'newmin' ? 0 : 1, why: next.label === 'newmin' ? why : `${x} ≥ ${m}, so ${m} stays the minimum.` };
    }
    case 'insertion': {
      if (f.label !== 'key') return null;
      const k = val(f, f.ptrs?.i); const left = val(f, f.ptrs?.i === undefined ? undefined : f.ptrs.i - 1);
      if (k === undefined || left === undefined) return null;
      return { prompt: `Key is ${k}. Does it need to slide left?`, options: ['Yes: shift bigger values right', 'No: it is already in place'], answer: next.label === 'cmp' ? 0 : 1, why: next.label === 'cmp' ? `${left} > ${k}, so ${left} shifts right to make room.` : `${left} ≤ ${k}: ${k} stays where it is.` };
    }
    case 'merge': {
      if (f.label !== 'cmp') return null;
      const m = /compare (-?\d+) and (-?\d+)/.exec(f.note); const k = f.ptrs?.k;
      if (!m || k === undefined || !next.array) return null;
      const [a, b] = [Number(m[1]), Number(m[2])];
      if (a === b) return null;
      return { prompt: `Merging: ${a} (left part) or ${b} (right part). Which goes next?`, options: [String(a), String(b)], answer: a <= b ? 0 : 1, why: `${Math.min(a, b)} is smaller, so it is copied into the merged list first.` };
    }
    case 'quick': {
      if (f.label !== 'cmp') return null;
      const x = val(f, f.ptrs?.j); const p = val(f, markAt(f, 'pivot'));
      if (x === undefined || p === undefined) return null;
      return { prompt: `Pivot is ${p}. Where does ${x} belong?`, options: [`Left of the pivot (swap it in)`, 'Right of the pivot (leave it)'], answer: next.label === 'swap' ? 0 : 1, why: next.label === 'swap' ? `${x} < ${p}, so it is swapped into the "smaller" part.` : `${x} ≥ ${p}, so it stays on the larger side.` };
    }
    case 'linear': {
      if (f.label !== 'cmp') return null;
      const x = val(f, f.ptrs?.i);
      if (x === undefined) return null;
      return { prompt: `Looking for ${target}. Is ${x} the one?`, options: ['Found it', 'Keep looking'], answer: next.label === 'found' ? 0 : 1, why };
    }
    case 'binary': {
      if (f.label !== 'mid') return null;
      const v = val(f, f.ptrs?.mid);
      if (v === undefined) return null;
      const ans = next.label === 'found' ? 0 : next.label === 'left' ? 1 : 2;
      return { prompt: `The middle value is ${v} and you want ${target}. What next?`, options: ['Found it', 'Search the left half', 'Search the right half'], answer: ans, why };
    }
    case 'stack': case 'queue': {
      const out = algo === 'stack' ? 'pop' : 'dequeue';
      const items = f.list?.items ?? [];
      if (next.label !== out || items.length < 2) return null;
      const right = algo === 'stack' ? items[items.length - 1] : items[0];
      const wrong = algo === 'stack' ? items[0] : items[items.length - 1];
      const opts = uniq([String(right), String(wrong)]);
      if (opts.length < 2) return null;
      return { prompt: `${out}() removes one value. Which one?`, options: opts, answer: 0, why: algo === 'stack' ? `Last in, first out: ${right} was pushed last, so it comes out first.` : `First in, first out: ${right} joined first, so it leaves first.` };
    }
    case 'bst': {
      if (next.label !== 'cmp') return null;
      const m = /^(-?\d+) [<≥] (-?\d+): go (left|right)/.exec(next.note);
      if (!m) return null;
      return { prompt: `Inserting ${m[1]}. At node ${m[2]}, which way?`, options: ['Go left', 'Go right'], answer: m[3] === 'left' ? 0 : 1, why: next.note };
    }
    case 'bfs': {
      if (next.label !== 'visit' || !f.graph || f.graph.frontier.length < 2) return null;
      const opts = f.graph.frontier.slice(0, 4).map(String);
      const a = opts.indexOf(String(next.graph?.current));
      if (a < 0) return null;
      return { prompt: 'Which node does BFS visit next?', options: opts, answer: a, why: `BFS takes the node at the front of the queue: ${next.graph?.current}.` };
    }
    case 'dfs': {
      if (next.label !== 'visit' || !f.graph || next.graph?.current === undefined || f.graph.visited.length === 0) return null;
      const unvisited = [0, 1, 2, 3, 4, 5, 6].filter((n) => !f.graph!.visited.includes(n));
      if (unvisited.length < 2) return null;
      const right = next.graph.current;
      const opts = uniq([right, ...unvisited.filter((n) => n !== right)]).slice(0, 4).sort((x, y) => x - y).map(String);
      return { prompt: 'Which node does DFS visit next?', options: opts, answer: opts.indexOf(String(right)), why: `DFS goes deeper from the current node first: it visits ${right}.` };
    }
    case 'fib': {
      if (f.label !== 'call') return null;
      const k = Number(/fib\((\d+)\)/.exec(f.note)?.[1]);
      if (!Number.isFinite(k)) return null;
      return { prompt: `fib(${k}) was just called. What does it do?`, options: ['Return right away (base case)', 'Call fib(n-1) and fib(n-2)'], answer: next.label === 'base' ? 0 : 1, why: k < 2 ? `${k} < 2 is the base case: it returns ${k}.` : `${k} ≥ 2, so it needs fib(${k - 1}) and fib(${k - 2}) first.` };
    }
    case 'queens': {
      if (next.label !== 'try' || !next.board?.try) return null;
      const [r, c] = next.board.try;
      return { prompt: `Row ${r}, column ${c}: can a queen go there?`, options: ['Safe', 'Attacked'], answer: next.board.bad ? 1 : 0, why: next.board.bad ? 'Another queen shares its column or a diagonal.' : 'No queen shares its column or diagonals.' };
    }
    default: return null;
  }
}

// Picks up to `max` decision points spread evenly across the run (the first one included, so the lesson asks early),
// so a lesson asks a handful of questions, not dozens.
export function quizPlan(algo: string, frames: Frame[], target: number, max = 7): number[] {
  const all: number[] = [];
  for (let i = 0; i < frames.length - 1; i++) if (quizAt(algo, frames, i, target)) all.push(i);
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, k) => all[Math.round((k * (all.length - 1)) / (max - 1))]);
}

// 1 star for finishing, 2 for at least 70% right, 3 for all right. A lesson without questions earns 3 by finishing.
export function starsFor(right: number, asked: number): 1 | 2 | 3 {
  if (asked === 0 || right === asked) return 3;
  return right / asked >= 0.7 ? 2 : 1;
}

export interface LearnLog { stars: Record<string, number>; bestCombo: number; lessons: number; days: Record<string, number> }
const KEY = 'byterush-learn';
export const DAILY_LESSONS = 3;
export const loadLearn = (): LearnLog => ({ stars: {}, bestCombo: 0, lessons: 0, days: {}, ...getPref<Partial<LearnLog>>(KEY, {}) });
// Records a finished lesson; returns the updated log and whether this run beat the algorithm's best stars.
export function recordLesson(algo: string, stars: number, combo: number, day = todayKey()): { log: LearnLog; improved: boolean } {
  const log = loadLearn();
  const improved = stars > (log.stars[algo] ?? 0);
  const next: LearnLog = { stars: { ...log.stars, [algo]: Math.max(stars, log.stars[algo] ?? 0) }, bestCombo: Math.max(log.bestCombo, combo), lessons: log.lessons + 1, days: { ...log.days, [day]: (log.days[day] ?? 0) + 1 } };
  const keep = Object.keys(next.days).sort().slice(-60); next.days = Object.fromEntries(keep.map((d) => [d, next.days[d]]));
  setPref(KEY, next);
  return { log: next, improved };
}
