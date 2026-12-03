import { useState } from 'react';
import Modal from './Modal';
import CodeBlock from './CodeBlock';
import { translateCode } from '../services/api';
import { LANGS, type QLang } from '../utils/languages';

interface Props {
  lang: QLang; code: string; stdin: string;
  onOpen: (to: QLang, code: string, stdin: string) => void; // open the translation in that language's Playground
  onOpenSettings: () => void;
}
type State = { phase: 'pick' } | { phase: 'busy'; to: QLang } | { phase: 'done'; to: QLang; code: string; notes: string[] } | { phase: 'error'; to: QLang; message: string; code?: string };

// "🔁 Translate": the same program in another language (one AI request), ready to open in that language's Playground.
export default function TranslateButton({ lang, code, stdin, onOpen, onOpenSettings }: Props) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState<State>({ phase: 'pick' });
  const go = async (to: QLang) => {
    setSt({ phase: 'busy', to });
    const r = await translateCode(code, lang, to);
    setSt(r.ok ? { phase: 'done', to, code: r.code, notes: r.notes } : { phase: 'error', to, message: r.message, code: r.code });
  };
  const start = () => { setSt({ phase: 'pick' }); setOpen(true); };
  const targets = (Object.keys(LANGS) as QLang[]).filter((l) => l !== lang);

  return (<>
    <button type="button" onClick={start} disabled={!code.trim()} title="Translate this program into another language (one AI request)" aria-label="Translate"><span className="ti" aria-hidden="true">🔁</span><span className="tl">Translate</span></button>
    {open && (
      <Modal title={`🔁 Translate from ${LANGS[lang].icon} ${LANGS[lang].name}`} onClose={() => setOpen(false)} wide={st.phase === 'done'}>
        {st.phase === 'pick' && (<>
          <p className="muted">Same logic, same input and output, written in another language. Uses one AI request.</p>
          <div className="tr-langs">
            {targets.map((t) => <button key={t} className="tr-lang" onClick={() => void go(t)}><span>{LANGS[t].icon}</span>{LANGS[t].name}</button>)}
          </div>
        </>)}
        {st.phase === 'busy' && <p className="pulse">Translating to {LANGS[st.to].name}…</p>}
        {st.phase === 'error' && (<>
          <div className="err">{st.message}</div>
          <div className="row">
            {['quota', 'invalid_key', 'no_key', 'model'].includes(st.code ?? '') && <button className="primary" onClick={() => { setOpen(false); onOpenSettings(); }}>Open Settings</button>}
            <button onClick={() => void go(st.to)}>Try again</button>
            <button onClick={() => setSt({ phase: 'pick' })}>Pick another language</button>
          </div>
        </>)}
        {st.phase === 'done' && (<>
          <CodeBlock code={st.code} lang={st.to} raw />
          {st.notes.length > 0 && (<div className="tr-notes"><b>Good to know</b><ul>{st.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>)}
          <div className="row">
            <button className="primary" onClick={() => { setOpen(false); onOpen(st.to, st.code, stdin); }}>Open in {LANGS[st.to].icon} {LANGS[st.to].name} Playground</button>
            <button onClick={() => setSt({ phase: 'pick' })}>Another language</button>
          </div>
          <p className="muted small">Opening it switches ByteRush to {LANGS[st.to].name} and replaces the code in that Playground. Your {LANGS[lang].name} code stays where it is.</p>
        </>)}
      </Modal>
    )}
  </>);
}
