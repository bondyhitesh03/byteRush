import { useMemo } from 'react';
import { enclosingSymbol, indexModel, symbolLabel, useIntelModel } from '../../utils/intel';

// Error Coach + Project Intelligence: which function the error is in, and who calls it (from the latest analysis).
export default function IntelRelated({ project, file, line, onOpen }: { project?: string; file: string; line: number; onOpen: (file: string, line?: number) => void }) {
  const model = useIntelModel(project);
  const info = useMemo(() => {
    if (!model) return null;
    const sym = enclosingSymbol(model, file, line);
    if (!sym) return null;
    const ix = indexModel(model);
    const hit = ix.symbols.get(sym.id);
    const callers = (ix.callsTo.get(sym.id) ?? []).filter((c) => c.from !== sym.id);
    return { sym, path: hit?.file.path ?? file, callers: callers.slice(0, 4).map((c) => ({ label: symbolLabel(ix, c.from), file: c.file, line: c.line })), more: Math.max(0, callers.length - 4) };
  }, [model, file, line]);
  if (!info) return null;
  return (
    <p className="small coach-related">🧠 This is inside <b>{info.sym.qual}</b>{info.sym.kind === 'class' ? '' : '()'}
      {info.callers.length ? <>, which is called by {info.callers.map((c, i) => <span key={i}>{i ? ', ' : ' '}<button className="linkbtn" onClick={() => onOpen(c.file, c.line)}>{c.label}</button></span>)}{info.more ? ` and ${info.more} more` : ''}. The cause may be in what they pass to it.</> : <>, which nothing else in the project calls.</>}
    </p>
  );
}
