import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import type { CompileError } from '../types/run';
import type { editor } from 'monaco-editor';
import { registerSmartSuggestions, useSmartSuggest } from '../utils/smartSuggest';
import { usePalette } from '../hooks/useTheme';
import { defineEditorThemes, editorThemeFor } from '../utils/themes';
import { formatCode } from '../utils/formatCode';
import type { QLang } from '../utils/languages';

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

interface Props { language?: string; highlightLine?: number | null; theme: 'dark' | 'light'; value: string; onChange: (v: string) => void; onRun: () => void; errors: CompileError[] }

export default function CodeEditor({ language, highlightLine, theme, value, onChange, onRun, errors }: Props) {
  const ed = useRef<Parameters<OnMount>[0] | null>(null);
  const mo = useRef<Parameters<OnMount>[1] | null>(null);
  const [suggest] = useSmartSuggest();
  const palette = usePalette();
  const runRef = useRef(onRun);
  runRef.current = onRun;

  useEffect(() => {
    const model = ed.current?.getModel();
    const monaco = mo.current;
    if (!model || !monaco) return;
    monaco.editor.setModelMarkers(model, 'javac', errors.map((e) => {
      const line = Math.min(Math.max(e.line, 1), model.getLineCount());
      return { startLineNumber: line, endLineNumber: line, startColumn: 1, endColumn: model.getLineMaxColumn(line),
        message: e.message, severity: monaco.MarkerSeverity.Error };
    }));
  }, [errors]);

  const decos = useRef<string[]>([]);
  useEffect(() => {
    const e = ed.current;
    if (!e) return;
    decos.current = e.deltaDecorations(decos.current, highlightLine
      ? [{ range: { startLineNumber: highlightLine, startColumn: 1, endLineNumber: highlightLine, endColumn: 1 }, options: { isWholeLine: true, className: 'exec-line' } }] : []);
    if (highlightLine) e.revealLineInCenterIfOutsideViewport(highlightLine);
  }, [highlightLine]);

  return (
    <Editor height="100%" language={language ?? 'java'} theme={editorThemeFor(palette, theme)} value={value}
      beforeMount={(monaco) => { defineEditorThemes(monaco); registerFormatters(monaco); }}
      onChange={(v) => onChange(v ?? '')}
      onMount={(editor, monaco) => {
        ed.current = editor; mo.current = monaco;
        registerSmartSuggestions(monaco);
        // Ctrl/Cmd + Enter runs the code of THIS editor. (editor.addCommand registers a page-wide shortcut that is never removed, so
        // with several editors mounted - e.g. the hidden Notebook - the wrong one ran.) A capture listener on this editor's own
        // element also stops Monaco's built-in "insert line below" from firing.
        const node = editor.getDomNode();
        if (!node) return;
        const onKey = (e: KeyboardEvent) => {
          if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.isComposing) return;
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) runRef.current();
        };
        node.addEventListener('keydown', onKey, true);
        editor.onDidDispose(() => node.removeEventListener('keydown', onKey, true));
      }}
      options={{ fontSize: 14, minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 12 }, automaticLayout: true,
        // Smart suggestions on / off (the 💡 switch in the Playground and Settings)
        quickSuggestions: suggest ? { other: true, comments: false, strings: false } : false, suggestOnTriggerCharacters: suggest,
        wordBasedSuggestions: suggest ? 'currentDocument' : 'off', parameterHints: { enabled: suggest }, snippetSuggestions: suggest ? 'inline' : 'none',
        tabCompletion: suggest ? 'on' : 'off', acceptSuggestionOnEnter: suggest ? 'smart' : 'off', suggest: { showWords: suggest, preview: suggest } }} />
  );
}
