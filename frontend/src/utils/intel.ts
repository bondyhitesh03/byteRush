// Project Intelligence helpers used by the panel, the editor, Git and the Error Coach: change impact, search, the map
// layout and a tiny shared store of the latest analysis per project. Everything here works on the real analysis.
import { useEffect, useState } from 'react';
import type { IntelCall, IntelFile, IntelIssue, IntelModel, IntelSeverity, IntelSymbol } from '../services/api';

export const SEVERITIES: IntelSeverity[] = ['critical', 'high', 'medium', 'low', 'info'];
export const SEVERITY_LABEL: Record<IntelSeverity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };
export const SEVERITY_ICON: Record<IntelSeverity, string> = { critical: '⛔', high: '🔺', medium: '⚠️', low: '🔸', info: 'ℹ️' };
export const LANG_ICON: Record<string, string> = { python: '🐍', js: '🟨', java: '☕', c: '🔷', cpp: '🔷', ts: '🟦' };
export const KIND_ICON: Record<string, string> = { function: 'ƒ', method: 'ƒ', constructor: '⚙', destructor: '⚙', class: '◆', interface: '◇', enum: '▤', record: '◆', struct: '◆', union: '◆', variable: '𝑥', constant: 'π', field: '·', local: '𝑥' };
export const CALLABLE = new Set(['function', 'method', 'constructor', 'destructor']);
export const TYPEISH = new Set(['class', 'interface', 'enum', 'record', 'struct', 'union']);
export const isCode = (f: IntelFile) => Boolean(f.lang);

// ---------- shared store ----------
const models = new Map<string, IntelModel>();
const listeners = new Set<() => void>();
export const intelStore = {
  get: (project: string | undefined) => (project ? models.get(project) : undefined),
  set: (project: string, m: IntelModel | null) => { if (m) models.set(project, m); else models.delete(project); listeners.forEach((l) => l()); },
};
export function useIntelModel(project: string | undefined): IntelModel | undefined {
  const [, bump] = useState(0);
  useEffect(() => { const l = () => bump((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return intelStore.get(project);
}

// ---------- lookups ----------
export function indexModel(m: IntelModel) {
  const files = new Map(m.files.map((f) => [f.path, f]));
  const symbols = new Map<string, { file: IntelFile; sym: IntelSymbol }>();
  for (const f of m.files) for (const s of f.symbols) symbols.set(s.id, { file: f, sym: s });
  const callsTo = new Map<string, IntelCall[]>(); const callsFrom = new Map<string, IntelCall[]>();
  for (const c of m.calls) { (callsTo.get(c.to) ?? callsTo.set(c.to, []).get(c.to)!).push(c); (callsFrom.get(c.from) ?? callsFrom.set(c.from, []).get(c.from)!).push(c); }
  const importers = new Map<string, string[]>(); const imports = new Map<string, string[]>();
  for (const e of m.edges) { (importers.get(e.to) ?? importers.set(e.to, []).get(e.to)!).push(e.from); (imports.get(e.from) ?? imports.set(e.from, []).get(e.from)!).push(e.to); }
  const issuesByFile = new Map<string, IntelIssue[]>();
  for (const x of m.issues) (issuesByFile.get(x.file) ?? issuesByFile.set(x.file, []).get(x.file)!).push(x);
  return { files, symbols, callsTo, callsFrom, importers, imports, issuesByFile };
}
export type IntelIndex = ReturnType<typeof indexModel>;
export const symbolLabel = (ix: IntelIndex, id: string) => (id.startsWith('file:') ? `${id.slice(5)} (top level)` : ix.symbols.get(id)?.sym.qual ?? id);
export const fileOfNode = (id: string) => (id.startsWith('file:') ? id.slice(5) : id.split('#')[0]);

// The function or class that contains a line (the innermost one).
export function enclosingSymbol(m: IntelModel, file: string, line: number): IntelSymbol | null {
  const f = m.files.find((x) => x.path === file || x.path.endsWith(`/${file}`));
  if (!f) return null;
  let best: IntelSymbol | null = null;
  for (const s of f.symbols) if ((CALLABLE.has(s.kind) || TYPEISH.has(s.kind)) && s.line <= line && (s.endLine ?? s.line) >= line && (!best || (s.endLine ?? s.line) - s.line < (best.endLine ?? best.line) - best.line)) best = s;
  return best;
}

// ---------- change impact ----------
export interface ImpactItem { file: string; line?: number; label: string; reason: string }
export interface Impact { confirmed: ImpactItem[]; possible: ImpactItem[]; tests: (ImpactItem & { how: 'imports it' | 'name matches' })[] }
const stem = (p: string) => p.split('/').pop()!.replace(/\.[^.]+$/, '').replace(/^test_|_test$|\.test$|\.spec$|Tests?$/gi, '').toLowerCase();
export function impactOf(m: IntelModel, ix: IntelIndex, target: { file: string } | { symbol: string }): Impact {
  const confirmed = new Map<string, ImpactItem>(); const possible = new Map<string, ImpactItem>();
  let origin: string;
  if ('file' in target) {
    origin = target.file;
    for (const e of m.edges.filter((x) => x.to === target.file)) confirmed.set(e.from, { file: e.from, line: e.lines[0], label: e.from, reason: `${e.kind === 'include' ? 'includes' : e.kind === 'uses' ? 'uses' : 'imports'} it${e.names.length ? ` (${e.names.slice(0, 3).join(', ')})` : ''}` });
    const mine = new Set(ix.files.get(target.file)?.symbols.map((s) => s.id));
    for (const c of m.calls) if (mine.has(c.to) && c.file !== target.file) {
      const item = { file: c.file, line: c.line, label: c.file, reason: `${c.kind === 'creates' ? 'creates' : 'calls'} ${ix.symbols.get(c.to)?.sym.qual}` };
      if (c.confidence === 'confirmed') { if (!confirmed.has(c.file)) confirmed.set(c.file, item); } else if (!confirmed.has(c.file)) possible.set(c.file, { ...item, reason: `${item.reason} (inferred)` });
    }
  } else {
    const hit = ix.symbols.get(target.symbol);
    origin = hit?.file.path ?? '';
    for (const c of ix.callsTo.get(target.symbol) ?? []) {
      if (c.from === target.symbol) continue;
      const key = `${c.file}:${c.line}`;
      const item = { file: c.file, line: c.line, label: symbolLabel(ix, c.from), reason: `${c.kind === 'creates' ? 'creates' : 'calls'} it at line ${c.line}` };
      if (c.confidence === 'confirmed') confirmed.set(key, item); else possible.set(key, { ...item, reason: `${item.reason} (inferred)` });
    }
    const named = hit && Object.prototype.hasOwnProperty.call(m.refIndex, hit.sym.name) ? m.refIndex[hit.sym.name] : []; // not Object's own "constructor"
    if (hit) for (const [p, line] of named) {
      if (p === origin && line >= hit.sym.line && line <= (hit.sym.endLine ?? hit.sym.line)) continue;
      const key = `${p}:${line}`;
      if (confirmed.has(key) || possible.has(key)) continue;
      const sees = p === origin || (ix.imports.get(p) ?? []).includes(origin);
      if (sees) possible.set(key, { file: p, line, label: `${p}:${line}`, reason: `mentions "${hit.sym.name}" here` });
    }
  }
  // Files that depend on the confirmed ones (two more steps) may be affected too.
  const direct = new Set([...confirmed.values()].map((x) => x.file));
  let frontier = [...direct]; const seen = new Set([origin, ...direct]);
  for (let depth = 2; depth <= 3 && frontier.length; depth++) {
    const next: string[] = [];
    for (const f of frontier) for (const imp of ix.importers.get(f) ?? []) if (!seen.has(imp)) { seen.add(imp); next.push(imp); possible.set(imp, { file: imp, label: imp, reason: `depends on ${f}, which depends on what you change` }); }
    frontier = next;
  }
  const affected = new Set([...confirmed.values(), ...possible.values()].map((x) => x.file));
  const tests: Impact['tests'] = [];
  for (const f of m.files) if (f.kind === 'test') {
    if (affected.has(f.path)) tests.push({ file: f.path, label: f.path, reason: 'depends on what you change', how: 'imports it' });
    else if (stem(f.path) && stem(f.path) === stem(origin)) tests.push({ file: f.path, label: f.path, reason: `its name matches ${origin.split('/').pop()}`, how: 'name matches' });
  }
  return { confirmed: [...confirmed.values()], possible: [...possible.values()].filter((x) => !direct.has(x.file) || x.line !== undefined), tests };
}

// ---------- search ----------
export type SearchKind = 'all' | 'files' | 'functions' | 'classes' | 'variables' | 'dependencies' | 'issues';
export interface SearchHit { kind: Exclude<SearchKind, 'all'>; label: string; detail: string; file?: string; line?: number; symbol?: string; issue?: string; score: number }
export function searchModel(m: IntelModel, q: string, kind: SearchKind): SearchHit[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const score = (text: string) => { const t = text.toLowerCase(); return t === s ? 100 : t.startsWith(s) ? 80 : t.includes(s) ? 50 : 0; };
  const hits: SearchHit[] = [];
  const want = (k: SearchHit['kind']) => kind === 'all' || kind === k;
  for (const f of m.files) {
    if (want('files')) { const sc = Math.max(score(f.path.split('/').pop()!), score(f.path) - 10); if (sc) hits.push({ kind: 'files', label: f.path, detail: f.purpose.text, file: f.path, score: sc }); }
    for (const sym of f.symbols) {
      const k: SearchHit['kind'] | null = CALLABLE.has(sym.kind) ? 'functions' : TYPEISH.has(sym.kind) ? 'classes' : ['variable', 'constant', 'field', 'local'].includes(sym.kind) ? 'variables' : null;
      if (!k || !want(k)) continue;
      const sc = Math.max(score(sym.name), score(sym.qual) - 5);
      if (sc) hits.push({ kind: k, label: sym.qual, detail: `${sym.kind}${sym.params ? `(${sym.params.join(', ')})` : ''} · ${f.path}:${sym.line}`, file: f.path, line: sym.line, symbol: sym.id, score: sc - (sym.kind === 'local' ? 15 : 0) });
    }
    if (want('dependencies')) for (const imp of f.imports) { const sc = score(imp.module); if (sc) hits.push({ kind: 'dependencies', label: imp.module, detail: `${imp.kind}${imp.resolved ? ` → ${imp.resolved}` : ''} · imported in ${f.path}:${imp.line}`, file: f.path, line: imp.line, score: sc }); }
  }
  if (want('issues')) for (const x of m.issues) { const sc = Math.max(score(x.title), x.message.toLowerCase().includes(s) ? 45 : 0, score(x.rule)); if (sc) hits.push({ kind: 'issues', label: x.title, detail: `${x.file}:${x.line} · ${x.message}`, file: x.file, line: x.line, issue: x.id, score: sc }); }
  return hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, 150);
}

// ---------- map layout ----------
export interface MapNode { id: string; kind: 'file' | 'folder'; label: string; x: number; y: number; w: number; h: number; file?: IntelFile; folder?: string; count?: number; rows?: { sym: IntelSymbol; y: number }[]; more?: number }
export interface MapBox { key: string; label: string; x: number; y: number; w: number; h: number; collapsed: boolean; count: number }
export const NODE_W = 200; const NODE_H = 42; const ROW_H = 22; const MAX_ROWS = 12; const PAD = 14; const HEAD = 30; const GAP = 44;
export const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

// Rank = how far down the import chain a file sits (files nothing imports come first), so the map reads left to right.
export function ranks(m: IntelModel): Map<string, number> {
  const out = new Map<string, number>(); const adj = new Map<string, string[]>(); const indeg = new Map<string, number>();
  for (const f of m.files) if (isCode(f)) { adj.set(f.path, []); indeg.set(f.path, 0); }
  for (const e of m.edges) if (adj.has(e.from) && adj.has(e.to)) { adj.get(e.from)!.push(e.to); indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1); }
  const visiting = new Set<string>();
  const depth = (v: string): number => {
    if (out.has(v)) return out.get(v)!;
    if (visiting.has(v)) return 0;
    visiting.add(v);
    let d = 0;
    for (const [u, tos] of adj) if (tos.includes(v) && u !== v) d = Math.max(d, depth(u) + 1);
    visiting.delete(v); out.set(v, d); return d;
  };
  for (const v of adj.keys()) depth(v);
  return out;
}

export function layoutMap(m: IntelModel, opts: { collapsed: Set<string>; expanded: Set<string>; visible: Set<string> | null; offsets: Record<string, { dx: number; dy: number }>; allFiles: boolean }) {
  const rk = ranks(m);
  const files = m.files.filter((f) => (opts.allFiles ? f.kind !== 'asset' : isCode(f)) && (!opts.visible || opts.visible.has(f.path)));
  const groups = new Map<string, IntelFile[]>();
  for (const f of files) (groups.get(dirOf(f.path)) ?? groups.set(dirOf(f.path), []).get(dirOf(f.path))!).push(f);
  const order = [...groups.entries()].map(([k, fs]) => ({ k, fs: fs.sort((a, b) => (rk.get(a.path) ?? 0) - (rk.get(b.path) ?? 0) || a.path.localeCompare(b.path)), r: Math.min(...fs.map((f) => rk.get(f.path) ?? 0)) }))
    .sort((a, b) => a.r - b.r || a.k.localeCompare(b.k));
  const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(order.length * 1.4))));
  const colY = Array(cols).fill(0) as number[];
  const boxes: MapBox[] = []; const nodes: MapNode[] = [];
  order.forEach((g, i) => {
    const col = i < cols ? i : colY.indexOf(Math.min(...colY));
    const x = col * (NODE_W + PAD * 2 + GAP * 2);
    const y = colY[col];
    const collapsed = opts.collapsed.has(g.k);
    let h = HEAD + PAD;
    if (collapsed) {
      const o = opts.offsets[`folder:${g.k}`] ?? { dx: 0, dy: 0 };
      nodes.push({ id: `folder:${g.k}`, kind: 'folder', label: g.k || '/', x: x + PAD + o.dx, y: y + h + o.dy, w: NODE_W, h: NODE_H + 6, folder: g.k, count: g.fs.length });
      h += NODE_H + 6 + PAD;
    } else for (const f of g.fs) {
      const exp = opts.expanded.has(f.path);
      const syms = exp ? f.symbols.filter((s) => CALLABLE.has(s.kind) || TYPEISH.has(s.kind)).filter((s) => s.scope !== 'local') : [];
      const shown = syms.slice(0, MAX_ROWS);
      const nh = NODE_H + (exp ? Math.max(1, shown.length) * ROW_H + (syms.length > MAX_ROWS ? ROW_H : 0) + 6 : 0);
      const o = opts.offsets[f.path] ?? { dx: 0, dy: 0 };
      const ny = y + h + o.dy;
      nodes.push({ id: f.path, kind: 'file', label: f.path.split('/').pop()!, x: x + PAD + o.dx, y: ny, w: NODE_W, h: nh, file: f, rows: shown.map((s, k) => ({ sym: s, y: ny + NODE_H + k * ROW_H + ROW_H / 2 + 2 })), more: syms.length - shown.length });
      h += nh + 12;
    }
    h += PAD - 12 + (collapsed ? 0 : 12);
    boxes.push({ key: g.k, label: g.k || `${m.project} /`, x, y, w: NODE_W + PAD * 2, h, collapsed, count: g.fs.length });
    colY[col] += h + GAP;
  });
  const width = Math.max(...boxes.map((b) => b.x + b.w), 400);
  const height = Math.max(...boxes.map((b) => b.y + b.h), 300);
  return { boxes, nodes, width, height };
}
