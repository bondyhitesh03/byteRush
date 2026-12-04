import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import type { IntelModel, IntelSeverity } from '../../services/api';
import { CALLABLE, KIND_ICON, LANG_ICON, SEVERITIES, SEVERITY_ICON, layoutMap, type IntelIndex, type MapNode } from '../../utils/intel';

export type Selection = { type: 'file'; id: string } | { type: 'symbol'; id: string } | { type: 'folder'; id: string } | null;
interface Props {
  model: IntelModel; ix: IntelIndex; selection: Selection; matches: Set<string>; scanning: boolean; reducedMotion: boolean;
  onSelect: (s: Selection) => void; onOpen: (file: string, line?: number) => void;
}

// The interactive project map: folders as containers, files as nodes (expandable into their functions and classes),
// imports as lines and calls as arrows. Pan by dragging the background, zoom with the wheel or the buttons, drag nodes.
export default function IntelMap({ model, ix, selection, matches, scanning, reducedMotion, onSelect, onOpen }: Props) {
  const big = model.files.filter((f) => f.lang).length > 60;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => (big ? new Set(model.files.map((f) => (f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''))) : new Set()));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [offsets, setOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [isolate, setIsolate] = useState<string | null>(null);
  const [allFiles, setAllFiles] = useState(false);
  const [view, setView] = useState({ x: 20, y: 20, k: 1 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  const selFile = selection?.type === 'file' ? selection.id : selection?.type === 'symbol' ? selection.id.split('#')[0] : null;
  const visible = useMemo(() => {
    if (!isolate) return null;
    const s = new Set([isolate, ...(ix.imports.get(isolate) ?? []), ...(ix.importers.get(isolate) ?? [])]);
    for (const c of model.calls) { const a = c.file; const b = c.to.split('#')[0]; if (a === isolate) s.add(b); if (b === isolate) s.add(a); }
    return s;
  }, [isolate, ix, model.calls]);
  const lay = useMemo(() => layoutMap(model, { collapsed, expanded, visible, offsets, allFiles }), [model, collapsed, expanded, visible, offsets, allFiles]);
  const nodeOf = useMemo(() => {
    const m = new Map<string, MapNode>();
    for (const n of lay.nodes) if (n.kind === 'file') m.set(n.id, n);
    for (const n of lay.nodes) if (n.kind === 'folder') for (const f of model.files) if ((f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '') === n.folder) m.set(f.path, n);
    return m;
  }, [lay, model.files]);
  const rowOf = useMemo(() => { const m = new Map<string, { n: MapNode; y: number }>(); for (const n of lay.nodes) for (const r of n.rows ?? []) m.set(r.sym.id, { n, y: r.y }); return m; }, [lay]);

  // Highlights for the selection: what it depends on, what depends on it, and (for a function) what it calls.
  const hl = useMemo(() => {
    const deps = new Set<string>(); const users = new Set<string>(); const callees = new Set<string>(); const callers = new Set<string>();
    if (selFile) { for (const t of ix.imports.get(selFile) ?? []) deps.add(t); for (const t of ix.importers.get(selFile) ?? []) users.add(t); }
    if (selection?.type === 'symbol') { for (const c of ix.callsFrom.get(selection.id) ?? []) callees.add(c.to); for (const c of ix.callsTo.get(selection.id) ?? []) callers.add(c.from); }
    return { deps, users, callees, callers };
  }, [selection, selFile, ix]);

  const fit = () => {
    const el = box.current; if (!el) return;
    const k = Math.min(1.4, Math.max(0.25, Math.min((el.clientWidth - 40) / lay.width, (el.clientHeight - 80) / lay.height)));
    setView({ k, x: (el.clientWidth - lay.width * k) / 2, y: 56 });
  };
  useEffect(fit, [model.fingerprint, isolate, allFiles]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bring the selected file into view.
  useEffect(() => {
    if (!selFile) return;
    const n = nodeOf.get(selFile); const el = box.current;
    if (!n || !el) return;
    const sx = n.x * view.k + view.x; const sy = n.y * view.k + view.y;
    if (sx < 0 || sy < 40 || sx + n.w * view.k > el.clientWidth || sy + n.h * view.k > el.clientHeight) setView((v) => ({ ...v, x: el.clientWidth / 2 - (n.x + n.w / 2) * v.k, y: el.clientHeight / 2 - (n.y + 40) * v.k }));
  }, [selFile]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomBy = (f: number, cx?: number, cy?: number) => setView((v) => {
    const el = box.current; const px = cx ?? (el?.clientWidth ?? 600) / 2; const py = cy ?? (el?.clientHeight ?? 400) / 2;
    const k = Math.min(2.5, Math.max(0.2, v.k * f));
    return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
  });
  const onWheel = (e: RWheelEvent) => { const r = box.current!.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); };
  useEffect(() => { const el = box.current; if (!el) return; const stop = (e: WheelEvent) => e.preventDefault(); el.addEventListener('wheel', stop, { passive: false }); return () => el.removeEventListener('wheel', stop); }, []);
  const down = (e: RPointerEvent, id?: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const o = id ? offsets[id] ?? { dx: 0, dy: 0 } : { dx: view.x, dy: view.y };
    drag.current = { kind: id ? 'node' : 'pan', id, sx: e.clientX, sy: e.clientY, ox: o.dx, oy: o.dy, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx; const dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.kind === 'pan') setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else setOffsets((o) => ({ ...o, [d.id!]: { dx: d.ox + dx / view.k, dy: d.oy + dy / view.k } }));
  };
  const up = () => { const d = drag.current; drag.current = null; if (d?.kind === 'pan' && !d.moved) onSelect(null); return d?.moved; };

  const worst = (path: string): IntelSeverity | null => { const xs = ix.issuesByFile.get(path) ?? []; return SEVERITIES.find((s) => xs.some((x) => x.severity === s)) ?? null; };
  const unused = useMemo(() => new Set(model.issues.filter((x) => x.rule === 'unused-function').map((x) => `${x.file}:${x.line}`)), [model.issues]);
  const anchor = (n: MapNode, side: 'l' | 'r', y?: number) => ({ x: side === 'r' ? n.x + n.w : n.x, y: y ?? n.y + 21 });
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const back = b.x < a.x + 10;
    const c = Math.max(50, Math.abs(b.x - a.x) / 2);
    return back ? `M${a.x},${a.y} C${a.x + 60},${a.y} ${b.x + 60 + (b.x === a.x ? 40 : 0)},${b.y} ${b.x + (b.x === a.x ? 0 : 0)},${b.y}` : `M${a.x},${a.y} C${a.x + c},${a.y} ${b.x - c},${b.y} ${b.x},${b.y}`;
  };

  // File-to-file lines (merged when folders are collapsed).
  const fileEdges = useMemo(() => {
    const seen = new Map<string, { a: MapNode; b: MapNode; cls: string; kind: string }>();
    for (const e of model.edges) {
      const a = nodeOf.get(e.from); const b = nodeOf.get(e.to);
      if (!a || !b || a === b) continue;
      const k = `${a.id}→${b.id}`;
      const cls = selFile ? (e.from === selFile ? 'dep' : e.to === selFile ? 'user' : 'dim') : '';
      const prev = seen.get(k);
      if (!prev || (prev.cls === 'dim' && cls !== 'dim')) seen.set(k, { a, b, cls, kind: e.kind });
    }
    return [...seen.values()];
  }, [model.edges, nodeOf, selFile]);
  // Call arrows: drawn when at least one end is a visible function row (expanded file) or the selected function.
  const callEdges = useMemo(() => {
    const out: { d: string; cls: string; key: string }[] = [];
    for (const c of model.calls) {
      const fromRow = rowOf.get(c.from); const toRow = rowOf.get(c.to);
      if (!fromRow && !toRow) continue;
      const a = fromRow ? anchor(fromRow.n, 'r', fromRow.y) : (() => { const n = nodeOf.get(c.file); return n ? anchor(n, 'r') : null; })();
      const b = toRow ? anchor(toRow.n, 'l', toRow.y) : (() => { const n = nodeOf.get(c.to.split('#')[0]); return n ? anchor(n, 'l') : null; })();
      if (!a || !b || (fromRow && toRow && fromRow.n === toRow.n && c.from === c.to)) continue;
      const on = selection?.type === 'symbol' && (c.from === selection.id || c.to === selection.id);
      out.push({ d: fromRow && toRow && fromRow.n === toRow.n ? `M${a.x},${a.y} C${a.x + 40},${a.y} ${a.x + 40},${b.y} ${a.x - 4},${b.y}` : curve(a, b), cls: `${c.confidence === 'inferred' ? 'inferred' : ''} ${on ? 'on' : selection?.type === 'symbol' ? 'dim' : ''}`, key: `${c.from}>${c.to}@${c.line}` });
    }
    return out;
  }, [model.calls, rowOf, nodeOf, selection]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleExpand = (path: string) => setExpanded((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const toggleFolder = (k: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const reset = () => { setOffsets({}); setIsolate(null); setExpanded(new Set()); setCollapsed(big ? new Set(lay.boxes.map((b) => b.key)) : new Set()); setTimeout(fit, 0); };
  const codeFiles = model.files.filter((f) => f.lang);

  return (
    <div className={`ix-map ${reducedMotion ? 'still' : ''} ${scanning ? 'scanning' : ''}`} ref={box} onWheel={onWheel} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up}>
      <div className="ix-maptools" onPointerDown={(e) => e.stopPropagation()}>
        <button onClick={() => zoomBy(1.2)} title="Zoom in" aria-label="Zoom in">＋</button>
        <button onClick={() => zoomBy(1 / 1.2)} title="Zoom out" aria-label="Zoom out">－</button>
        <button onClick={fit} title="Fit the whole map on screen">⤢ Fit</button>
        <button onClick={reset} title="Put every node back and show everything">↺ Reset</button>
        <span className="ix-sep" />
        <button className={isolate ? 'on' : ''} disabled={!selFile && !isolate} onClick={() => setIsolate(isolate ? null : selFile)} title="Show only the selected file and the files it talks to">{isolate ? '◉ Show all' : '◎ Isolate'}</button>
        <button onClick={() => setExpanded(expanded.size ? new Set() : new Set(lay.nodes.filter((n) => n.kind === 'file').slice(0, 40).map((n) => n.id)))} title="Show the functions and classes inside every file">{expanded.size ? '▾ Collapse files' : '▸ Show functions'}</button>
        <button className={allFiles ? 'on' : ''} onClick={() => setAllFiles(!allFiles)} title="Also show configuration and documentation files">{allFiles ? '✓ ' : ''}All files</button>
      </div>
      {codeFiles.length === 0 ? <div className="ix-empty-map"><b>No code files to map.</b><span className="muted small">Add .py, .js, .java, .c or .cpp files to the project.</span></div> : (
        <svg className="ix-svg" role="img" aria-label="Project map: files and how they connect">
          <defs>
            <marker id="ix-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="ix-arrowhead" /></marker>
            <marker id="ix-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="ix-arrowhead on" /></marker>
            <filter id="ix-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {lay.boxes.map((b) => (
              <g key={b.key} className={`ix-box ${b.collapsed ? 'collapsed' : ''}`}>
                <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={14} />
                <g className="ix-box-head" onPointerDown={(e) => e.stopPropagation()} onClick={() => toggleFolder(b.key)} role="button" tabIndex={0} aria-label={`${b.collapsed ? 'Open' : 'Close'} folder ${b.label}`}
                  onKeyDown={(e) => { if (e.key === 'Enter') toggleFolder(b.key); }}>
                  <text x={b.x + 12} y={b.y + 19}>{b.collapsed ? '▸' : '▾'} 📁 {b.label}</text>
                  <text x={b.x + b.w - 12} y={b.y + 19} textAnchor="end" className="ix-count">{b.count} file{b.count === 1 ? '' : 's'}</text>
                </g>
              </g>
            ))}
            {fileEdges.map((e) => <path key={`${e.a.id}>${e.b.id}`} d={curve(anchor(e.a, 'r'), anchor(e.b, 'l'))} className={`ix-edge ${e.kind} ${e.cls}`} markerEnd={e.cls === 'dep' || e.cls === 'user' ? 'url(#ix-arrow-on)' : 'url(#ix-arrow)'} />)}
            {callEdges.map((c) => <path key={c.key} d={c.d} className={`ix-call ${c.cls}`} markerEnd="url(#ix-arrow-on)" />)}
            {lay.nodes.map((n) => {
              const f = n.file;
              const sev = f ? worst(f.path) : null;
              const isSel = n.kind === 'file' ? selection?.type === 'file' && selection.id === n.id : selection?.type === 'folder' && selection.id === n.folder;
              const rel = f ? (hl.deps.has(f.path) ? 'dep' : hl.users.has(f.path) ? 'user' : '') : '';
              const dim = selFile && !isSel && !rel && f?.path !== selFile;
              const match = f && matches.has(f.path);
              return (
                <g key={n.id} className={`ix-node ${n.kind} ${isSel || f?.path === selFile ? 'sel' : ''} ${rel} ${dim ? 'dim' : ''} ${match ? 'match' : ''} ${sev ? `sev-${sev}` : ''}`}
                  onPointerDown={(e) => down(e, n.id)} onPointerUp={(e) => { e.stopPropagation(); const moved = up(); if (!moved) onSelect(n.kind === 'file' ? { type: 'file', id: n.id } : { type: 'folder', id: n.folder! }); }}
                  onDoubleClick={(e) => { e.stopPropagation(); if (f) onOpen(f.path); else toggleFolder(n.folder!); }}
                  role="button" tabIndex={0} aria-label={f ? `${f.path}${sev ? `, has ${sev} problems` : ''}` : `Folder ${n.label}, ${n.count} files`}
                  onKeyDown={(e) => { if (e.key === 'Enter') { if (e.shiftKey && f) onOpen(f.path); else onSelect(f ? { type: 'file', id: n.id } : { type: 'folder', id: n.folder! }); } }}>
                  {(isSel || f?.path === selFile) && <rect x={n.x - 3} y={n.y - 3} width={n.w + 6} height={n.h + 6} rx={13} className="ix-halo" filter="url(#ix-glow)" />}
                  <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={10} className="ix-card" />
                  {n.kind === 'folder' ? <>
                    <text x={n.x + 12} y={n.y + 20} className="ix-title">📁 {n.label}</text>
                    <text x={n.x + 12} y={n.y + 37} className="ix-sub">{n.count} files · double-click to open</text>
                  </> : f && <>
                    <text x={n.x + 10} y={n.y + 18} className="ix-title">{LANG_ICON[f.lang] ?? '📄'} {n.label.length > 20 ? `${n.label.slice(0, 19)}…` : n.label}</text>
                    <text x={n.x + 10} y={n.y + 34} className="ix-sub">{f.parseError ? '⛔ syntax error' : f.kind === 'test' ? '🧪 test' : f.entry ? '▶ starts here' : f.kind === 'header' ? 'header' : `${f.counts.functions} ƒ · ${f.counts.classes} ◆ · ${f.lines} lines`}</text>
                    {sev && <text x={n.x + n.w - 30} y={n.y + 18} className="ix-badge" aria-hidden>{SEVERITY_ICON[sev]}{f.counts.issues}</text>}
                    {(f.counts.functions + f.counts.classes > 0) && <g className="ix-expander" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); toggleExpand(f.path); }} role="button" aria-label={`${expanded.has(f.path) ? 'Hide' : 'Show'} the functions in ${f.path}`}>
                      <rect x={n.x + n.w - 26} y={n.y + 25} width={18} height={14} rx={4} /><text x={n.x + n.w - 17} y={n.y + 36} textAnchor="middle">{expanded.has(f.path) ? '−' : '+'}</text></g>}
                    {n.rows?.map((r) => {
                      const sSel = selection?.type === 'symbol' && selection.id === r.sym.id;
                      const sRel = hl.callees.has(r.sym.id) ? 'callee' : hl.callers.has(r.sym.id) ? 'caller' : '';
                      const isUnused = unused.has(`${f.path}:${r.sym.line}`);
                      return (
                        <g key={r.sym.id} className={`ix-row ${sSel ? 'sel' : ''} ${sRel} ${isUnused ? 'unused' : ''} ${matches.has(r.sym.id) ? 'match' : ''}`} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}
                          onClick={(e) => { e.stopPropagation(); onSelect({ type: 'symbol', id: r.sym.id }); }} onDoubleClick={(e) => { e.stopPropagation(); onOpen(f.path, r.sym.line); }} role="button" aria-label={`${r.sym.kind} ${r.sym.qual}`}>
                          <rect x={n.x + 6} y={r.y - 10} width={n.w - 12} height={20} rx={5} />
                          <text x={n.x + 14} y={r.y + 4}><tspan className="ix-kind">{KIND_ICON[r.sym.kind] ?? '·'}</tspan> {(r.sym.qual.length > 22 ? `${r.sym.qual.slice(0, 21)}…` : r.sym.qual)}{r.sym.recursive ? ' ↻' : ''}{isUnused ? '  (unused)' : ''}</text>
                        </g>);
                    })}
                    {(n.more ?? 0) > 0 && <text x={n.x + 14} y={n.y + n.h - 9} className="ix-sub">+ {n.more} more (see the inspector)</text>}
                  </>}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      <div className="ix-legend" aria-hidden>
        <span><i className="l-dep" /> uses</span><span><i className="l-user" /> used by</span><span><i className="l-call" /> calls</span><span><i className="l-inf" /> inferred</span>
        <span>▶ entry</span><span>🧪 test</span><span>↻ recursive</span><span>{SEVERITY_ICON.high} problems</span>
      </div>
      {scanning && <div className="ix-scan" aria-hidden><span /></div>}
      <div className="ix-zoom small muted" aria-hidden>{Math.round(view.k * 100)}% · {codeFiles.length} code files{expanded.size ? ` · functions shown for ${expanded.size}` : ''}</div>
      {selection?.type === 'symbol' && CALLABLE.has(ix.symbols.get(selection.id)?.sym.kind ?? '') && !rowOf.has(selection.id) && (
        <button className="ix-showfn" onPointerDown={(e) => e.stopPropagation()} onClick={() => toggleExpand(selection.id.split('#')[0])}>Show its calls on the map</button>)}
    </div>
  );
}
