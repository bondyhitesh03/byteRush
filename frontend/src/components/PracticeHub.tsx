import { useMemo, useState } from 'react';
import { CHALLENGES } from '../data/challenges';
import { DIFF_ICON, type PracticeProblem } from '../types/question';
import { challengeToPractice, dailyChallenge, dailyLog, dailyStreak, mockLog, pickInterviewProblem, practiceForTopic, srsDue, srsStats, weakTopics } from '../utils/learning';
import { todayKey } from '../utils/dates';
import { LANGS, type QLang } from '../utils/languages';

const TOPIC_NAMES: Record<string, string> = { variables: 'Variables & types', conditionals: 'If / else', loops: 'Loops', strings: 'Strings', arrays: 'Arrays & lists', methods: 'Functions', nested: 'Nested loops', oop: 'OOP', math: 'Math', recursion: 'Recursion', dp: 'Dynamic programming', searching: 'Searching', 'binary search': 'Binary search', sorting: 'Sorting', hashing: 'Hashing', 'two pointers': 'Two pointers', stack: 'Stacks', queue: 'Queues', graphs: 'Graphs (BFS/DFS)', backtracking: 'Backtracking' };
export const topicName = (t: string) => TOPIC_NAMES[t] ?? t;
const mmss = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;

// 🎯 Daily challenge, mock interviews, revision and weak topics: built-in problems with verified tests, works offline.
export default function PracticeHub({ lang, onPractice, onOpenNotebook }: { lang: QLang; onPractice: (p: PracticeProblem) => void; onOpenNotebook: (id: string) => void }) {
  const today = todayKey();
  const daily = dailyChallenge(today);
  const { streak, solvedToday, best } = dailyStreak(today);
  const todayRec = dailyLog()[today];
  const [minutes, setMinutes] = useState(30);
  const [level, setLevel] = useState<'Easy' | 'Medium' | 'Hard' | 'mixed'>('mixed');
  const mocks = mockLog().slice(-5).reverse();
  const due = srsDue(lang, today);
  const srs = srsStats(lang);
  const wt = useMemo(() => weakTopics(lang), [lang]);
  const [browse, setBrowse] = useState(false);

  return (<>
    <section className="panel daily">
      <div className="phead"><h3>📅 Daily challenge</h3><span className="badge">🔥 {streak} day{streak === 1 ? '' : 's'}{best > streak ? ` · best ${best}` : ''}</span></div>
      <div className="daily-row">
        <div>
          <b>{DIFF_ICON[daily.difficulty]} {daily.title}</b>
          <div>{daily.topics.map((t) => <span key={t} className="chip">{topicName(t)}</span>)}</div>
          <p className="muted small">{solvedToday ? `✓ Solved today${todayRec?.seconds ? ` in ${mmss(todayRec.seconds)}` : ''} (${LANGS[(todayRec?.lang as QLang) ?? lang]?.name ?? ''}). A new one tomorrow.` : 'A new problem every day, the same for everyone. Solve it in any language to keep your challenge streak.'}</p>
        </div>
        <button className="primary" onClick={() => onPractice(challengeToPractice(daily, lang, 'daily'))}>{solvedToday ? 'Practise again' : `Solve in ${LANGS[lang].name}`}</button>
      </div>
    </section>

    <section className="panel">
      <div className="phead"><h3>⏱ Mock interview</h3></div>
      <p className="muted">A timed coding interview: one problem, a countdown, hidden tests, no AI help. When time is up your answer is submitted, and you get feedback (an optional AI review of your approach uses your Gemini key).</p>
      <div className="focus-settings">
        <label>Length <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label>Level <select value={level} onChange={(e) => setLevel(e.target.value as typeof level)}><option value="mixed">Mixed</option><option value="Easy">Easy</option><option value="Medium">Medium</option><option value="Hard">Hard</option></select></label>
        <button className="primary" onClick={() => onPractice(challengeToPractice(pickInterviewProblem(level), lang, 'mock', minutes))}>Start the interview</button>
      </div>
      {mocks.length > 0 && <div className="mock-list"><div className="label">RECENT INTERVIEWS</div>{mocks.map((m, i) => (
        <div key={i} className="mock-row"><span>{new Date(m.at).toLocaleDateString()} · {m.title}</span><span className={m.passed === m.total ? 'ok' : 'muted'}>{m.passed}/{m.total} tests · {mmss(m.seconds)}{m.timedOut ? ' · time ran out' : ''}</span></div>))}</div>}
    </section>

    <section className="panel">
      <div className="phead"><h3>🔁 Revision</h3><span className="badge">{srs.due} due · {srs.scheduled} scheduled · {srs.mastered} mastered</span></div>
      <p className="muted">Spaced repetition for your Notebook questions: you see a question again after 1, 3, 7 and 14 days. Rate each review Easy, Difficult or Needs revision. Add a question from its Notebook page (🔁 Revise).</p>
      {!due.length ? <p className="muted small">{srs.scheduled ? 'Nothing due today. 🎉' : 'No questions scheduled yet.'}</p>
        : due.map(({ id, item }) => <div key={id} className="mock-row"><span>{item.title}</span><button onClick={() => onOpenNotebook(id)}>Review</button></div>)}
    </section>

    <section className="panel">
      <div className="phead"><h3>🧭 Weak topics</h3></div>
      {wt.graded === 0 ? <p className="muted">Solve a few daily challenges, interviews or topic problems in {LANGS[lang].name} and ByteRush will show where you lose the most tests.</p> : <>
        <p className="muted small">Based on your {wt.graded} graded attempt{wt.graded === 1 ? '' : 's'} in {LANGS[lang].name}.</p>
        {wt.weak.length ? wt.weak.map((s) => {
          const c = practiceForTopic(s.topic);
          return <div key={s.topic} className="mock-row"><span><b>{topicName(s.topic)}</b> <small className="muted">{s.passRate}% of tests passed in {s.attempts} attempts</small></span>{c && <button onClick={() => onPractice(challengeToPractice(c, lang, 'topic'))}>Practise</button>}</div>;
        }) : <div className="okbox">No weak topics right now: every topic you tried is above 60% of tests passed.</div>}
      </>}
      {wt.untried.length > 0 && <p className="small">Not tried yet: {wt.untried.slice(0, 10).map((t) => { const c = practiceForTopic(t); return c ? <button key={t} className="linkbtn" style={{ marginRight: 8 }} onClick={() => onPractice(challengeToPractice(c, lang, 'topic'))}>{topicName(t)}</button> : null; })}</p>}
    </section>

    <section className="panel">
      <div className="phead"><h3>📚 All built-in problems</h3><button onClick={() => setBrowse(!browse)}>{browse ? 'Hide' : `Show ${CHALLENGES.length}`}</button></div>
      <p className="muted small">Classic practice problems with tests verified against a reference solution. They work offline in every language.</p>
      {browse && CHALLENGES.map((c) => <div key={c.id} className="mock-row"><span>{DIFF_ICON[c.difficulty]} {c.title} <small className="muted">{c.topics.map(topicName).join(', ')}</small></span><button onClick={() => onPractice(challengeToPractice(c, lang, 'topic'))}>Practise</button></div>)}
    </section>
  </>);
}
