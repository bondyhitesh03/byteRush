import { useState } from 'react';
import { INTERVALS, srsAdd, srsLoad, srsRate, srsRemove, type Rating } from '../utils/learning';
import { dayDiff, todayKey } from '../utils/dates';

// 🔁 Revise: spaced repetition for one Notebook question (1, 3, 7, 14 days). When it is due, rate how the review went.
export default function RevisionControl({ lang, id, title }: { lang: string; id: string; title: string }) {
  const [, bump] = useState(0);
  const it = srsLoad(lang)[id];
  const today = todayKey();
  const act = (fn: () => void) => { fn(); bump((n) => n + 1); };
  if (!it) return <button className="nb-starbtn" onClick={() => act(() => srsAdd(lang, id, title))} title="Review this question again after 1, 3, 7 and 14 days">🔁 Revise</button>;
  if (it.mastered) return <span className="nb-rev"><span className="ok small">✓ Mastered</span> <button className="linkbtn small" onClick={() => act(() => srsAdd(lang, id, title))}>revise again</button></span>;
  const due = it.due <= today;
  if (!due) {
    const days = dayDiff(today, it.due);
    return <span className="nb-rev small muted">🔁 Next review in {days} day{days === 1 ? '' : 's'} (step {it.step + 1}/{INTERVALS.length}) <button className="linkbtn" onClick={() => act(() => srsRemove(lang, id))}>stop</button></span>;
  }
  const rate = (r: Rating) => act(() => srsRate(lang, id, r));
  return (
    <span className="nb-rev" role="group" aria-label="How did this review go?">
      <b className="warn small">🔁 Due for revision. How did it go?</b>
      <button onClick={() => rate('easy')} title="Easy: see it after a longer gap">😀 Easy</button>
      <button onClick={() => rate('difficult')} title="Difficult: same gap again">😐 Difficult</button>
      <button onClick={() => rate('again')} title="Needs revision: tomorrow again">😕 Needs revision</button>
    </span>
  );
}
