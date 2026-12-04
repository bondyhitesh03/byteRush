import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import { useEffect, useRef, useState } from 'react';
import type { CompileError } from '../types/run';
import type { editor } from 'monaco-editor';
import { registerSmartSuggestions, useSmartSuggest } from '../utils/smartSuggest';
import { usePalette } from '../hooks/useTheme';
import { defineEditorThemes, editorThemeFor } from '../utils/themes';
import { formatCode } from '../utils/formatCode';
import type { QLang } from '../utils/languages';
import { PREF, usePref } from '../utils/prefs';
import { registerInlineAi } from '../utils/inlineAi';

// Shift+Alt+F ("Format Document") uses ByteRush's formatter for these languages (JavaScript, HTML and CSS have the editor's own).
let formattersReady = false;
function registerFormatters(monaco: Monaco) {
  if (formattersReady) return;
  formattersReady = true;
  for (const [id, lang] of [['java', 'java'], ['python', 'python'], ['c', 'c'], ['cpp', 'cpp']] as [string, QLang][]) {
    monaco.languages.registerDocumentFormattingEditProvider(id, {
      provideDocumentFormattingEdits(model: editor.ITextModel) {
        const text = model.getValue();
        const out = formatCode(text, lang);
        return out === text ? [] : [{ range: model.getFullModelRange(), text: out }];
      },
    });
  }
}

// AI review notes: shown as blue/yellow squiggles, never as red compiler errors, so a guess is never mistaken for a real error.
export interface IntelMarker { line: number; message: string; severity: 'error' | 'warning' | 'info' }
export interface AiMarker { line: number; endLine?: number; message: string; severity: 'info' | 'warning' }
interface Props {
  language?: string; highlightLine?: number | null; theme: 'dark' | 'light'; value: string; onChange: (v: string) => void; onRun: () => void; errors: CompileError[];
  path?: string; // a separate model (and undo history) per file in a project
  breakpoints?: number[]; onToggleBreakpoint?: (line: number) => void; // click the gutter to set a breakpoint
  debugLine?: number | null; // the line the debugger is paused on
  aiMarkers?: AiMarker[];
  intelMarkers?: IntelMarker[]; // findings of Project Intelligence for this file
  onSave?: () => void; // Ctrl/⌘ + S
  onEditor?: (editor: editor.IStandaloneCodeEditor | null, monaco: Monaco | null) => void;
  readOnly?: boolean;
}

export default function CodeEditor({ language, highlightLine, theme, value, onChange, onRun, errors, path, breakpoints, onToggleBreakpoint, debugLine, aiMarkers, intelMarkers, onSave, onEditor, readOnly }: Props) {
  const ed = useRef<Parameters<OnMount>[0] | null>(null);
  const mo = useRef<Parameters<OnMount>[1] | null>(null);
  const [suggest] = useSmartSuggest();
  // Settings → Editor
  const [fontSize] = usePref(PREF.fontSize, 14);
  const [minimap] = usePref(PREF.minimap, false);
  const [wrap] = usePref(PREF.wordWrap, false);
  const [sticky] = usePref(PREF.stickyScroll, false);
  const [brackets] = usePref(PREF.bracketColors, true);
  const [inlineAi] = usePref(PREF.inlineAi, false);
  const palette = usePalette();
  const runRef = useRef(onRun);
  runRef.current = onRun;
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const bpRef = useRef(onToggleBreakpoint);
  bpRef.current = onToggleBreakpoint;
  const [ready, setReady] = useState(0); // bumps when the editor (or its model) changes, so markers and decorations are re-applied

  useEffect(() => {
    const model = ed.current?.getModel();
    const monaco = mo.current;
    if (!model || !monaco) return;
    monaco.editor.setModelMarkers(model, 'javac', errors.map((e) => {
      const line = Math.min(Math.max(e.line, 1), model.getLineCount());
      return { startLineNumber: line, endLineNumber: line, startColumn: 1, endColumn: model.getLineMaxColumn(line),
        message: e.message, severity: monaco.MarkerSeverity.Error, source: 'compiler' };
    }));
  }, [errors, ready]);

  useEffect(() => {
    const model = ed.current?.getModel();
    const monaco = mo.current;
    if (!model || !monaco) return;
    monaco.editor.setModelMarkers(model, 'byterush-ai', (aiMarkers ?? []).map((m) => {
      const line = Math.min(Math.max(m.line, 1), model.getLineCount());
      const end = Math.min(Math.max(m.endLine ?? line, line), model.getLineCount());
      return { startLineNumber: line, endLineNumber: end, startColumn: 1, endColumn: model.getLineMaxColumn(end),
        message: `AI suggestion (not a verified error): ${m.message}`, severity: m.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info, source: 'ByteRush AI review' };
    }));
  }, [aiMarkers, ready]);

  useEffect(() => {
    const model = ed.current?.getModel();
    const monaco = mo.current;
    if (!model || !monaco) return;
    monaco.editor.setModelMarkers(model, 'byterush-intel', (intelMarkers ?? []).map((m) => {
      const line = Math.min(Math.max(m.line, 1), model.getLineCount());
      return { startLineNumber: line, endLineNumber: line, startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1, endColumn: model.getLineMaxColumn(line),
        message: m.message, severity: m.severity === 'error' ? monaco.MarkerSeverity.Error : m.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info, source: 'Project Intelligence' };
    }));
  }, [intelMarkers, ready]);

  // Breakpoints (red dots) and the paused line (yellow) from the debugger.
  const bpDecos = useRef<string[]>([]);
  useEffect(() => {
    const e = ed.current;
    if (!e) return;
    const model = e.getModel();
    const max = model?.getLineCount() ?? 1;
    const items: editor.IModelDeltaDecoration[] = (breakpoints ?? []).filter((l) => l >= 1 && l <= max).map((l) => ({ range: { startLineNumber: l, startColumn: 1, endLineNumber: l, endColumn: 1 }, options: { glyphMarginClassName: 'bp-glyph', glyphMarginHoverMessage: { value: 'Breakpoint (click to remove)' }, stickiness: 1 } }));
    if (debugLine && debugLine <= max) items.push({ range: { startLineNumber: debugLine, startColumn: 1, endLineNumber: debugLine, endColumn: 1 }, options: { isWholeLine: true, className: 'debug-line', glyphMarginClassName: 'debug-arrow' } });
    bpDecos.current = e.deltaDecorations(bpDecos.current, items);
    if (debugLine) e.revealLineInCenterIfOutsideViewport(debugLine);
  }, [breakpoints, debugLine, ready]);
  useEffect(() => () => onEditor?.(null, null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const decos = useRef<string[]>([]);
  useEffect(() => {
    const e = ed.current;
    if (!e) return;
    decos.current = e.deltaDecorations(decos.current, highlightLine
      ? [{ range: { startLineNumber: highlightLine, startColumn: 1, endLineNumber: highlightLine, endColumn: 1 }, options: { isWholeLine: true, className: 'exec-line' } }] : []);
    if (highlightLine) e.revealLineInCenterIfOutsideViewport(highlightLine);
  }, [highlightLine]);

  return (
    <Editor height="100%" language={language ?? 'java'} theme={editorThemeFor(palette, theme)} value={value} path={path}
      beforeMount={(monaco) => { defineEditorThemes(monaco); registerFormatters(monaco); }}
      onChange={(v) => onChange(v ?? '')}
      onMount={(editor, monaco) => {
        ed.current = editor; mo.current = monaco;
        registerSmartSuggestions(monaco);
        registerInlineAi(monaco);
        onEditor?.(editor, monaco);
        setReady((n) => n + 1);
        editor.onDidChangeModel(() => setReady((n) => n + 1));
        // Click the gutter (left of the line numbers) to add or remove a breakpoint.
        editor.onMouseDown((ev) => {
          const t = ev.target.type;
          if (!bpRef.current || !ev.target.position) return;
          if (t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || (t === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS && ev.event.altKey)) bpRef.current(ev.target.position.lineNumber);
        });
        editor.addAction({ id: 'byterush-toggle-breakpoint', label: 'ByteRush: Toggle breakpoint', keybindings: [monaco.KeyCode.F9], run: (ed2) => { const l = ed2.getPosition()?.lineNumber; if (l && bpRef.current) bpRef.current(l); } });
        // Ctrl/Cmd + Enter runs the code of THIS editor. (editor.addCommand registers a page-wide shortcut that is never removed, so
        // with several editors mounted - e.g. the hidden Notebook - the wrong one ran.) A capture listener on this editor's own
        // element also stops Monaco's built-in "insert line below" from firing.
        const node = editor.getDomNode();
        if (!node) return;
        const onKey = (e: KeyboardEvent) => {
          if ((e.key === 's' || e.key === 'S') && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && saveRef.current) { e.preventDefault(); e.stopPropagation(); saveRef.current(); return; }
          if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.isComposing) return;
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) runRef.current();
        };
        node.addEventListener('keydown', onKey, true);
        editor.onDidDispose(() => node.removeEventListener('keydown', onKey, true));
      }}
      options={{ fontSize, minimap: { enabled: minimap }, scrollBeyondLastLine: false, padding: { top: 12 }, automaticLayout: true,
        wordWrap: wrap ? 'on' : 'off', stickyScroll: { enabled: sticky }, bracketPairColorization: { enabled: brackets }, guides: { bracketPairs: brackets ? 'active' : false, indentation: true },
        inlineSuggest: { enabled: inlineAi, mode: 'subword' }, matchBrackets: 'always', folding: true, glyphMargin: Boolean(onToggleBreakpoint), readOnly: Boolean(readOnly), showFoldingControls: 'mouseover', multiCursorModifier: 'alt', renderLineHighlight: 'all', smoothScrolling: true,
        // Smart suggestions on / off (the 💡 switch in the Playground and Settings)
        quickSuggestions: suggest ? { other: true, comments: false, strings: false } : false, suggestOnTriggerCharacters: suggest,
        wordBasedSuggestions: suggest ? 'currentDocument' : 'off', parameterHints: { enabled: suggest }, snippetSuggestions: suggest ? 'inline' : 'none',
        tabCompletion: suggest ? 'on' : 'off', acceptSuggestionOnEnter: suggest ? 'smart' : 'off', suggest: { showWords: suggest, preview: suggest } }} />
  );
}
