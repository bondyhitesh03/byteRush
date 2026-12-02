import { useRef } from 'react';
import type { editor } from 'monaco-editor';

// A handle on the code editor on screen: the selected text, and jumping to a line.
export function useEditorRef() {
  const ref = useRef<editor.IStandaloneCodeEditor | null>(null);
  return {
    onEditor: (e: editor.IStandaloneCodeEditor | null) => { ref.current = e; },
    getSelection: (): string => {
      const e = ref.current; const sel = e?.getSelection(); const model = e?.getModel();
      return e && sel && model && !sel.isEmpty() ? model.getValueInRange(sel) : '';
    },
    reveal: (line: number) => {
      const e = ref.current; if (!e) return;
      e.revealLineInCenter(line); e.setPosition({ lineNumber: line, column: 1 }); e.focus();
    },
  };
}
