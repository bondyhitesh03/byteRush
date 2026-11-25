// "Format code": tidies code the way a style guide would, without changing what it does.
// Java, C, C++ and JavaScript: re-indents by braces (4 spaces), puts a space after if / for / while / switch / catch,
// "){" -> ") {", "}else" -> "} else", a space after commas, removes trailing spaces and extra blank lines.
// Python: indentation is part of the program, so only its width is normalised (4 spaces per level).
// Strings, characters, template strings and comments are never touched.
import type { QLang } from './languages';
import { normalizeCode } from './formatJava';

const IND = '    ';

// Splits one line into code and literal pieces so edits only touch code. Carries block-comment / template state across lines.
interface Scan { inBlock: boolean; inTemplate: boolean }
interface Piece { code: boolean; text: string }
function pieces(line: string, st: Scan, lang: QLang): Piece[] {
  const out: Piece[] = [];
  let buf = '';
  const flush = (code: boolean) => { if (buf) out.push({ code, text: buf }); buf = ''; };
  let i = 0;
  if (st.inBlock) {
    const end = line.indexOf('*/');
    if (end < 0) return [{ code: false, text: line }];
    out.push({ code: false, text: line.slice(0, end + 2) }); i = end + 2; st.inBlock = false;
  }
  if (st.inTemplate) {
    let j = i;
    while (j < line.length && line[j] !== '`') { if (line[j] === '\\') j++; j++; }
    if (j >= line.length) return [...out, { code: false, text: line.slice(i) }];
    out.push({ code: false, text: line.slice(i, j + 1) }); i = j + 1; st.inTemplate = false;
  }
  while (i < line.length) {
    const ch = line[i];
    const two = line.slice(i, i + 2);
    if ((two === '//' && lang !== 'python') || (lang === 'python' && ch === '#')) { flush(true); out.push({ code: false, text: line.slice(i) }); return out; }
    if (two === '/*' && lang !== 'python') {
      flush(true);
      const end = line.indexOf('*/', i + 2);
      if (end < 0) { out.push({ code: false, text: line.slice(i) }); st.inBlock = true; return out; }
      out.push({ code: false, text: line.slice(i, end + 2) }); i = end + 2; continue;
    }
    if (ch === '"' || ch === "'" || (ch === '`' && lang === 'js')) {
      flush(true);
      let j = i + 1;
      while (j < line.length && line[j] !== ch) { if (line[j] === '\\') j++; j++; }
      if (j >= line.length && ch === '`') { out.push({ code: false, text: line.slice(i) }); st.inTemplate = true; return out; }
      out.push({ code: false, text: line.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (ch === '/' && lang === 'js' && /(^|[(,=:[!&|?{};+\-*%<>~^])\s*$/.test(out.length && !buf.trim() ? '' : buf) && line[i + 1] !== '/' && line[i + 1] !== '*') { // a regex literal
      flush(true);
      let j = i + 1; let cls = false;
      while (j < line.length && (cls || line[j] !== '/')) { if (line[j] === '\\') j++; else if (line[j] === '[') cls = true; else if (line[j] === ']') cls = false; j++; }
      while (j + 1 < line.length && /[a-z]/.test(line[j + 1])) j++;
      out.push({ code: false, text: line.slice(i, j + 1) }); i = j + 1; continue;
    }
    buf += ch; i++;
  }
  flush(true);
  return out;
}

// Spacing inside code: around = == != <= >= && || += ..., around + - / % (and * outside C / C++), around < and > when they
// compare (not in generics or templates), after commas and for-loop semicolons, and after if / for / while.
const TEMPLATE = /^(vector|map|set|pair|queue|stack|priority_queue|deque|unordered_map|unordered_set|multiset|multimap|array|list|greater|less|function|tuple|bitset|template|static_cast|dynamic_cast|const_cast|reinterpret_cast|unique_ptr|shared_ptr|optional|numeric_limits|initializer_list)$/;
const OPS = ['>>>=', '>>=', '<<=', '**=', '//=', '===', '!==', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '&&', '||', '=>', ':=', '->', '::', '++', '--', '**', '//'];
const UNARY_AFTER = /^(return|case|throw|yield|in|and|or|not|else|print)$/;
interface Tidy { generic: number; paren: number; ternary: number; started: boolean; prev: string }

function tidyCode(src: string, lang: QLang, st: Tidy): string {
  const s = src
    .replace(/\b(if|for|while|switch|catch|synchronized|elif)\(/g, '$1 (')
    .replace(/\b(else|try|finally|do)\{/g, '$1 {')
    .replace(/\}(else|catch|finally)\b/g, '} $1')
    .replace(/([\w)])\{/g, '$1 {');
  let o = '';
  const prevChar = () => o.trimEnd().slice(-1) || (o ? '' : st.prev); // at the start of a piece: the end of the string before it
  const prevWord = () => /([A-Za-z_]\w*)\s*$/.exec(o)?.[1] ?? '';
  const pad = (op: string) => { o = o.trimEnd() + (o.trim() || st.started ? ' ' : '') + op + ' '; };
  const binary = () => /[\w)\]"'`]/.test(prevChar()) && !UNARY_AFTER.test(prevWord()) && !/\d[eE]$/.test(o.trimEnd());
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const op = OPS.find((x) => s.startsWith(x, i));
    if (op) {
      i += op.length;
      if (op === '->' || op === '::' || op === '++' || op === '--' || op === '**') { o += op; continue; } // never padded
      if ((op === '//=' || op === '//') && lang !== 'python') { o += op; continue; }
      pad(op);
      while (s[i] === ' ') i++;
      continue;
    }
    if (ch === '=') { // plain assignment (keyword arguments in Python stay tight: f(x=1))
      i++;
      if (lang === 'python' && st.paren > 0) o = o.trimEnd() + '=';
      else pad('=');
      while (s[i] === ' ') i++;
      continue;
    }
    if (ch === '<' || ch === '>') {
      const dbl = s[i + 1] === ch;
      if (ch === '<' && !dbl) {
        const w = prevWord();
        const generic = lang !== 'python' && lang !== 'js' && /\w$/.test(o) && (/^[A-Z]/.test(w) || TEMPLATE.test(w) || s[i + 1] === '>');
        if (generic) { st.generic++; o += '<'; i++; continue; }
      }
      if (ch === '>' && st.generic > 0) { st.generic--; o += '>'; i++; continue; }
      if (dbl) { // << or >> (shifts, cout / cin)
        i += 2;
        if (lang === 'cpp' || lang === 'c') pad(ch + ch); else o += ch + ch;
        while (s[i] === ' ' && (lang === 'cpp' || lang === 'c')) i++;
        continue;
      }
      i++;
      if (binary() || /["')\]]$/.test(o.trimEnd())) pad(ch); else o += ch;
      while (s[i] === ' ') i++;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '/' || ch === '%' || (ch === '*' && lang !== 'c' && lang !== 'cpp')) {
      i++;
      if (binary()) { pad(ch); while (s[i] === ' ') i++; } else o += ch;
      continue;
    }
    if (ch === '?' && lang !== 'python' && st.generic === 0 && s[i + 1] !== '.' && s[i + 1] !== '?') { st.ternary++; i++; pad('?'); while (s[i] === ' ') i++; continue; }
    if (ch === ':' && st.ternary > 0) { st.ternary--; i++; pad(':'); while (s[i] === ' ') i++; continue; }
    if (ch === '(' || ch === '[' || ch === '{') st.paren++;
    if (ch === ')' || ch === ']' || ch === '}') st.paren = Math.max(st.paren - 1, 0);
    if (ch === ',') { o = o.trimEnd() + ','; i++; while (s[i] === ' ') i++; if (i < s.length && !/[)\]}]/.test(s[i])) o += ' '; continue; }
    if (ch === ';') { o = o.trimEnd() + ';'; i++; while (s[i] === ' ') i++; if (i < s.length && !/[;)]/.test(s[i])) o += ' '; continue; }
    if (ch === ' ' && o.endsWith(' ')) { i++; continue; }
    o += ch; i++;
  }
  if (/\s$/.test(src)) o = o.trimEnd() + (/\s+$/.exec(src)?.[0] ?? ''); // keep the gap before a // comment
  if (o.trim()) { st.started = true; st.prev = o.trimEnd().slice(-1); }
  return o;
}

function braceFormat(src: string, lang: QLang): string {
  const st: Scan = { inBlock: false, inTemplate: false };
  const out: string[] = [];
  let depth = 0; // braces open
  let paren = 0; // ( and [ open across lines
  const switchAt: number[] = []; // brace depths that are switch blocks
  let caseOpen = false; // inside a "case x:" body
  let blank = 0;

  for (const raw of src.split('\n')) {
    const wasBlockOrTemplate = st.inBlock || st.inTemplate;
    const parts = pieces(raw.replace(/\s+$/, ''), st, lang);
    if (wasBlockOrTemplate) { out.push(raw.replace(/\s+$/, '')); blank = 0; continue; } // inside a comment / template: keep as written
    if (/^\s*#/.test(raw) && lang !== 'js') { out.push(raw.trim()); blank = 0; continue; } // #include / #define stay as written, at the margin
    const ts: Tidy = { generic: 0, paren: 0, ternary: 0, started: false, prev: '' };
    const line = parts.map((p) => { if (p.code) return tidyCode(p.text, lang, ts); ts.prev = p.text.slice(-1); ts.started = true; return p.text; }).join('').trim();
    if (!line) { if (++blank <= 1 && out.length) out.push(''); continue; }
    blank = 0;

    const code = parts.filter((p) => p.code).map((p) => p.text).join(' ');
    const opens = (code.match(/[{]/g) ?? []).length;
    const closes = (code.match(/[}]/g) ?? []).length;
    const leadingCloses = (/^[}\])]+/.exec(code.trim())?.[0] ?? '').replace(/[\])]/g, '').length;

    let level = depth - leadingCloses;
    const inSwitch = switchAt.length > 0 && switchAt[switchAt.length - 1] === depth;
    const isCase = /^(case\b.*|default\s*):/.test(line) || /^(case\b|default\b).*:\s*(\{)?\s*$/.test(line);
    if (inSwitch && leadingCloses === 0) {
      if (isCase) caseOpen = true;
      else if (caseOpen) level += 1;
    }
    if (leadingCloses > 0 && switchAt.length && switchAt[switchAt.length - 1] === depth) { switchAt.pop(); caseOpen = false; }
    const cont = paren > 0 && !/^[)\]]/.test(line) ? 1 : 0; // a line that continues an open ( or [
    out.push(IND.repeat(Math.max(level + cont, 0)) + line);

    if (/\bswitch\b/.test(code) && opens > closes) switchAt.push(depth + opens - closes);
    depth = Math.max(depth + opens - closes, 0);
    paren = Math.max(paren + (code.match(/[([]/g) ?? []).length - (code.match(/[)\]]/g) ?? []).length, 0);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

function pythonFormat(src: string): string {
  const st: Scan = { inBlock: false, inTemplate: false };
  const out: string[] = [];
  const widths: number[] = [0]; // indentation widths seen so far, one per level
  let bracket = 0; // inside ( [ { that spans lines: keep the line's own indentation
  let blank = 0;
  let inTriple: string | null = null;
  for (const raw0 of src.split('\n')) {
    const raw = raw0.replace(/\t/g, IND).replace(/\s+$/, '');
    if (inTriple) { out.push(raw); if (raw.includes(inTriple)) inTriple = null; continue; }
    if (!raw.trim()) { if (++blank <= 2 && out.length) out.push(''); continue; }
    blank = 0;
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trimStart();
    let line: string;
    if (bracket > 0) line = raw; // continuation: as written
    else {
      while (widths.length > 1 && lead < widths[widths.length - 1]) widths.pop();
      if (lead > widths[widths.length - 1]) widths.push(lead);
      const parts = pieces(body, st, 'python');
      const ts: Tidy = { generic: 0, paren: 0, ternary: 0, started: false, prev: '' };
      const tidy = parts.map((p) => { if (p.code) return tidyCode(p.text, 'python', ts); ts.prev = p.text.slice(-1); ts.started = true; return p.text.replace(/^#(?=[^\s!#])/, '# '); }).join('');
      line = IND.repeat(widths.length - 1) + tidy;
    }
    out.push(line);
    const triple = /("""|''')/.exec(body);
    if (triple && (body.split(triple[1]).length - 1) % 2 === 1) inTriple = triple[1];
    const code = pieces(body, { inBlock: false, inTemplate: false }, 'python').filter((p) => p.code).map((p) => p.text).join('');
    bracket = Math.max(bracket + (code.match(/[([{]/g) ?? []).length - (code.match(/[)\]}]/g) ?? []).length, 0);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

export function formatCode(input: string, lang: QLang): string {
  const code = (input ?? '').replace(/\r\n?/g, '\n');
  if (!code.trim()) return code;
  if (lang === 'python') return pythonFormat(code);
  // normalizeCode first gives line breaks back to code that arrived on one line (it leaves normal code alone).
  return braceFormat(normalizeCode(code, lang), lang);
}
