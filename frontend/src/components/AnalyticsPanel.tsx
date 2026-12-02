import type { CSSProperties } from 'react';
import type { Progress } from '../utils/progress';
import { DAILY_GOAL, WEEKLY_DAYS_GOAL } from '../utils/progress';
import type { Stats as ServerStats } from '../types/practice';
import { addDays, activeDaysInWeek, weekStart, prettyDay } from '../utils/dates';
import { dailyStreak, mockLog, srsStats, topicLog, topicScores } from '../utils/learning';
import { topicName } from './PracticeHub';
import { LANGS, type QLang } from '../utils/languages';

type Sum = { xp: number; runs: number; fixes: number; solves: number; analyses: number; questions: number; days: number };
function sumDays(p: Progress, from: string, to: string): Sum {
  const s: Sum = { xp: 0, runs: 0, fixes: 0, solves: 0, analyses: 0, questions: 0, days: 0 };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = p.daily[d]; if (!x) continue;
    s.xp += x.xp; s.runs += x.runs; s.fixes += x.fixes; s.solves += x.solves; s.analyses += x.analyses; s.questions += x.questions; if (x.xp > 0) s.days++;
  }
  return s;
}
const delta = (a: number, b: number) => (b === 0 ? (a ? '↑ new' : '') : a === b ? '= same' : a > b ? `↑ ${Math.round(((a - b) / b) * 100)}%` : `↓ ${Math.round(((b - a) / b) * 100)}%`);

// 📈 Analytics: only numbers from your real activity (XP days, runs, solves, graded tests, interviews, revision).
export default function AnalyticsPanel({ progress, today, stats, lang }: { progress: Progress; today: string; stats: ServerStats | null; lang: QLang }) {
  const ws = weekStart(today);
  const thisWeek = sumDays(progress, ws, today);
  const lastWeek = sumDays(progress, addDays(ws, -7), addDays(ws, -1));
  const month = sumDays(progress, addDays(today, -29), today);
  const weeks = Array.from({ length: 8 }, (_, i) => { const start = addDays(ws, -7 * (7 - i)); return { start, ...sumDays(progress, start, addDays(start, 6)) }; });
  const maxXp = Math.max(1, ...weeks.map((w) => w.xp));
  const tl = topicLog(); const builtinPassed = tl.reduce((n, a) => n + a.passed, 0); const builtinTotal = tl.reduce((n, a) => n + a.total, 0);
  const mocks = mockLog(); const secs = mocks.reduce((n, m) => n + m.seconds, 0);
  const srs = srsStats(lang);
  const ds = dailyStreak(today);
  const dayXp = progress.daily[today]?.xp ?? 0;
  const weekDays = activeDaysInWeek(progress.daily, today);
  const scores = topicScores(lang).filter((s) => s.attempts > 0).sort((a, b) => b.attempts - a.attempts).slice(0, 10);
  const row = (label: string, a: number, b: number) => <tr><td>{label}</td><td><b>{a}</b></td><td className="muted">{b}</td><td className="small">{delta(a, b)}</td></tr>;

  return (<>
    <section className="panel">
      <h3>This week</h3>
      <table className="an-table"><thead><tr><th /><th>This week</th><th>Last week</th><th /></tr></thead><tbody>
        {row('XP earned', thisWeek.xp, lastWeek.xp)}{row('Days active', thisWeek.days, lastWeek.days)}{row('Successful runs', thisWeek.runs, lastWeek.runs)}
        {row('Errors fixed', thisWeek.fixes, lastWeek.fixes)}{row('Problems solved', thisWeek.solves, lastWeek.solves)}{row('Questions asked', thisWeek.questions, lastWeek.questions)}
      </tbody></table>
      <p className="muted small">Last 30 days: {month.xp} XP on {month.days} days, {month.runs} runs, {month.solves} problems solved.</p>
    </section>

    <section className="panel">
      <h3>XP per week</h3>
      <div className="an-bars" role="img" aria-label="XP earned in each of the last 8 weeks">
        {weeks.map((w) => <div key={w.start} className="an-bar" title={`Week of ${prettyDay(w.start)}: ${w.xp} XP`}><span style={{ '--h': `${Math.round((w.xp / maxXp) * 100)}%` } as CSSProperties} /><small>{w.xp}</small><small className="muted">{prettyDay(w.start).replace(/^\w+, /, '')}</small></div>)}
      </div>
    </section>

    <section className="panel">
      <h3>Goals</h3>
      <div className="an-goals">
        <div><small>Today's XP</small><b>{Math.min(dayXp, DAILY_GOAL)} / {DAILY_GOAL}</b><span className="xpbar"><span style={{ width: `${Math.min(100, (dayXp / DAILY_GOAL) * 100)}%` }} /></span></div>
        <div><small>Active days this week</small><b>{weekDays} / {WEEKLY_DAYS_GOAL}</b><span className="xpbar"><span style={{ width: `${Math.min(100, (weekDays / WEEKLY_DAYS_GOAL) * 100)}%` }} /></span></div>
        <div><small>Daily challenge streak</small><b>{ds.streak} day{ds.streak === 1 ? '' : 's'}</b><small className="muted">best {ds.best}</small></div>
        <div><small>Revision ({LANGS[lang].name})</small><b>{srs.mastered} mastered</b><small className="muted">{srs.scheduled} scheduled · {srs.due} due · {srs.reviews} reviews</small></div>
      </div>
    </section>

    <section className="panel">
      <h3>Accuracy</h3>
      <div className="sgrid">
        <div className="scard"><span className="si">🎯</span><b>{stats?.accuracy ?? 0}%</b><small>tests passed on your Questions ({LANGS[lang].name})</small></div>
        <div className="scard"><span className="si">📚</span><b>{builtinTotal ? Math.round((100 * builtinPassed) / builtinTotal) : 0}%</b><small>tests passed on built-in problems ({tl.length} attempts, all languages)</small></div>
        <div className="scard"><span className="si">⏱</span><b>{mocks.length}</b><small>mock interviews · {Math.round(secs / 60)} minutes</small></div>
        <div className="scard"><span className="si">✅</span><b>{mocks.filter((m) => m.passed === m.total).length}</b><small>interviews fully solved</small></div>
      </div>
      {scores.length > 0 && <table className="an-table"><thead><tr><th>Topic ({LANGS[lang].name})</th><th>Attempts</th><th>Solved</th><th>Tests passed</th></tr></thead><tbody>
        {scores.map((s) => <tr key={s.topic}><td>{topicName(s.topic)}</td><td>{s.attempts}</td><td>{s.solved}</td><td className={s.passRate < 60 ? 'bad' : 'ok'}>{s.passRate}%</td></tr>)}</tbody></table>}
    </section>
  </>);
}
