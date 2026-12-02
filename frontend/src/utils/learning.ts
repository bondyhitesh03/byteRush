// Daily challenges, spaced-repetition revision, mock interviews, roadmap progress and weak-topic detection.
// All of it is computed from what you really did, stored in this browser like the rest of your progress (and mirrored
// to ~/ByteRush-Data on the desktop, and included in backups).
import { CHALLENGES, type Challenge } from '../data/challenges';
import { getPref, setPref } from './prefs';
import { starterFor, type QLang } from './languages';
import type { PracticeProblem } from '../types/question';
import { addDays, todayKey } from './dates';

export const LK = { daily: 'byterush-daily', topics: 'byterush-topic-log', mocks: 'byterush-mock-log', roadmap: 'byterush-roadmap', srs: (lang: string) => `byterush-srs-${lang}` } as const;

// ---------- built-in problems as Practice problems ----------
export function challengeToPractice(c: Challenge, lang: QLang, source: PracticeProblem['source'], timeLimitMin?: number): PracticeProblem {
  const ex = c.tests.slice(0, c.examples);
  return { title: c.title, difficulty: c.difficulty, statement: c.statement, concepts: c.topics, examples: ex.map((t) => ({ input: t.input.trimEnd(), output: t.output.trimEnd() })),
    starterCode: starterFor(lang), sampleInput: ex[0]?.input ?? '', localTests: c.tests, key: `builtin:${c.id}`, source, timeLimitMin, testCount: c.tests.length };
}
export const challengeById = (id: string) => CHALLENGES.find((c) => c.id === id);

// ---------- daily challenge ----------
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
// The same challenge for everyone on a given day; harder ones on weekends.
export function dailyChallenge(day = todayKey()): Challenge {
  const weekend = [0, 6].includes(new Date(`${day}T12:00:00`).getDay());
  const pool = CHALLENGES.filter((c) => (weekend ? c.difficulty !== 'Easy' : c.difficulty !== 'Hard'));
  return pool[hash(day) % pool.length];
}
export interface DailyRecord { id: string; lang: string; solved: boolean; seconds: number; at: string }
export const dailyLog = () => getPref<Record<string, DailyRecord>>(LK.daily, {});
export function recordDaily(day: string, rec: DailyRecord) { const log = dailyLog(); if (log[day]?.solved && !rec.solved) return; setPref(LK.daily, { ...log, [day]: rec }); }
// Days in a row with the daily challenge solved (today counts once solved; yesterday keeps the streak alive until tonight).
export function dailyStreak(day = todayKey()): { streak: number; solvedToday: boolean; best: number } {
  const log = dailyLog();
  const solved = (d: string) => Boolean(log[d]?.solved);
  let d = solved(day) ? day : addDays(day, -1); let streak = 0;
  while (solved(d)) { streak++; d = addDays(d, -1); }
  const days = Object.keys(log).filter(solved).sort(); let best = 0; let run = 0; let prev = '';
  for (const x of days) { run = prev && addDays(prev, 1) === x ? run + 1 : 1; best = Math.max(best, run); prev = x; }
  return { streak, solvedToday: solved(day), best };
}

// ---------- graded attempts by topic (weak topics) ----------
export interface TopicAttempt { at: string; topics: string[]; passed: number; total: number; source: string; lang: string; id?: string }
export const topicLog = () => getPref<TopicAttempt[]>(LK.topics, []);
export function recordTopicAttempt(a: TopicAttempt) { setPref(LK.topics, [...topicLog(), a].slice(-600)); }
export interface TopicScore { topic: string; attempts: number; solved: number; passRate: number }
export function topicScores(lang?: string): TopicScore[] {
  const by = new Map<string, { attempts: number; solved: number; passed: number; total: number }>();
  for (const a of topicLog()) {
    if (lang && a.lang !== lang) continue;
    for (const t of a.topics) {
      const s = by.get(t) ?? { attempts: 0, solved: 0, passed: 0, total: 0 };
      s.attempts++; s.passed += a.passed; s.total += a.total; if (a.total && a.passed === a.total) s.solved++;
      by.set(t, s);
    }
  }
  return [...by.entries()].map(([topic, s]) => ({ topic, attempts: s.attempts, solved: s.solved, passRate: s.total ? Math.round((100 * s.passed) / s.total) : 0 })).sort((a, b) => a.passRate - b.passRate);
}
// Weak: tried at least twice and under 60 % of tests passed. Untried: topics of the built-in problems you have never attempted.
export function weakTopics(lang?: string): { weak: TopicScore[]; untried: string[]; graded: number } {
  const scores = topicScores(lang);
  const all = [...new Set(CHALLENGES.flatMap((c) => c.topics))];
  return { weak: scores.filter((s) => s.attempts >= 2 && s.passRate < 60), untried: all.filter((t) => !scores.some((s) => s.topic === t)), graded: topicLog().filter((a) => !lang || a.lang === lang).length };
}
export function practiceForTopic(topic: string, exclude: string[] = []): Challenge | undefined {
  const done = new Set(topicLog().filter((a) => a.passed === a.total && a.id).map((a) => a.id));
  const pool = CHALLENGES.filter((c) => c.topics.includes(topic) && !exclude.includes(c.id));
  return pool.find((c) => !done.has(c.id)) ?? pool[Math.floor(Math.random() * pool.length)];
}

// ---------- mock interviews ----------
export interface MockRecord { at: string; id: string; title: string; difficulty: string; lang: string; minutes: number; passed: number; total: number; seconds: number; hints: number; peeked: boolean; timedOut: boolean }
export const mockLog = () => getPref<MockRecord[]>(LK.mocks, []);
export function recordMock(m: MockRecord) { setPref(LK.mocks, [...mockLog(), m].slice(-100)); }
export function pickInterviewProblem(level: 'Easy' | 'Medium' | 'Hard' | 'mixed'): Challenge {
  const recent = new Set(mockLog().slice(-8).map((m) => m.id));
  let pool = CHALLENGES.filter((c) => (level === 'mixed' ? c.difficulty !== 'Easy' || Math.random() < 0.3 : c.difficulty === level) && !recent.has(c.id));
  if (!pool.length) pool = CHALLENGES.filter((c) => level === 'mixed' || c.difficulty === level);
  if (!pool.length) pool = CHALLENGES;
  return pool[Math.floor(Math.random() * pool.length)];
}

// ---------- spaced repetition (notebook questions) ----------
export const INTERVALS = [1, 3, 7, 14]; // days
export type Rating = 'easy' | 'difficult' | 'again';
export interface SrsItem { title: string; step: number; due: string; added: string; mastered?: boolean; history: { at: string; rating: Rating }[] }
export const srsLoad = (lang: string) => getPref<Record<string, SrsItem>>(LK.srs(lang), {});
const srsSave = (lang: string, d: Record<string, SrsItem>) => setPref(LK.srs(lang), d);
export function srsAdd(lang: string, id: string, title: string) {
  const d = srsLoad(lang); const today = todayKey();
  d[id] = { title, step: 0, due: addDays(today, INTERVALS[0]), added: today, history: d[id]?.history ?? [] };
  srsSave(lang, d);
}
export function srsRemove(lang: string, id: string) { const d = srsLoad(lang); delete d[id]; srsSave(lang, d); }
// Easy: the next, longer interval (after 14 days it counts as mastered). Difficult: the same interval again. Needs revision: back to 1 day.
export function srsRate(lang: string, id: string, rating: Rating): SrsItem | null {
  const d = srsLoad(lang); const it = d[id]; if (!it) return null;
  const today = todayKey();
  let step = it.step;
  if (rating === 'easy') step = it.step + 1; else if (rating === 'again') step = 0;
  const mastered = step >= INTERVALS.length;
  const next: SrsItem = { ...it, step: Math.min(step, INTERVALS.length - 1), mastered, due: mastered ? '' : addDays(today, INTERVALS[Math.min(step, INTERVALS.length - 1)]), history: [...it.history, { at: today, rating }].slice(-30) };
  d[id] = next; srsSave(lang, d);
  return next;
}
export function srsDue(lang: string, day = todayKey()): { id: string; item: SrsItem }[] {
  return Object.entries(srsLoad(lang)).filter(([, it]) => !it.mastered && it.due && it.due <= day).map(([id, item]) => ({ id, item })).sort((a, b) => a.item.due.localeCompare(b.item.due));
}
export function srsStats(lang: string): { scheduled: number; due: number; mastered: number; reviews: number } {
  const all = Object.values(srsLoad(lang)); const today = todayKey();
  return { scheduled: all.filter((x) => !x.mastered).length, due: all.filter((x) => !x.mastered && x.due && x.due <= today).length, mastered: all.filter((x) => x.mastered).length, reviews: all.reduce((n, x) => n + x.history.length, 0) };
}

// ---------- roadmap progress ----------
export const roadmapDone = () => getPref<Record<string, string[]>>(LK.roadmap, {});
export function toggleRoadmapStep(track: string, step: string) {
  const d = roadmapDone(); const cur = new Set(d[track] ?? []);
  if (cur.has(step)) cur.delete(step); else cur.add(step);
  setPref(LK.roadmap, { ...d, [track]: [...cur] });
}
