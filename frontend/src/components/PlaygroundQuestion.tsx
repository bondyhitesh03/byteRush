import { useState } from 'react';

// A notebook question opened in the Playground, so you can practise it with the full editor.
export interface PgQuestion { noteId: string; number: number; title: string; question: string }

interface Props {
  q: PgQuestion;
  onSave: () => Promise<string | null>; // saves the playground code back to the notebook page; returns an error message on failure
  onBack: () => void; // go to the notebook page
  onClose: () => void; // stop showing the question
}

export default function PlaygroundQuestion({ q, onSave, onBack, onClose }: Props) {
  const [open, setOpen] = useState(true);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [problem, setProblem] = useState('');
  const save = async () => {
    if (state === 'saving') return;
    setState('saving'); setProblem('');
    const m = await onSave();
    if (m) { setState('error'); setProblem(m); } else setState('saved');
  };
  return (
    <div className={`pgq ${open ? '' : 'closed'}`}>
      <div className="pgq-head">
        <button className="pgq-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={open ? 'Hide the question' : 'Show the question'}>
          <span className="nb-chev">{open ? '▾' : '▸'}</span> <span className="nb-num">Q{q.number}</span> <b className="pgq-title">{q.title}</b>
        </button>
        <span className="pgq-from muted small">from your notebook</span>
        <div className="pgq-actions">
          {state === 'saved' && <span className="ok small">Saved to Q{q.number} ✓</span>}
          {state === 'error' && <span className="bad small">{problem}</span>}
          <button className="primary" onClick={() => void save()} disabled={state === 'saving'} title={`Copy the code and input from the playground into Question ${q.number} of your notebook`}>
            {state === 'saving' ? 'Saving…' : `💾 Save to Q${q.number}`}</button>
          <button onClick={onBack}>📒 Back to notebook</button>
          <button className="iconbtn" onClick={onClose} aria-label="Close the question" title="Close the question (your code stays)">✕</button>
        </div>
      </div>
      {open && <div className="pgq-body">{q.question}</div>}
    </div>
  );
}
