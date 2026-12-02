import type { Monaco } from '@monaco-editor/react';
import type { editor, Position, CancellationToken } from 'monaco-editor';
import { completeCode } from '../services/api';
import { PREF, getPref } from './prefs';

// Inline AI completion (Settings → Editor, off by default): after you pause typing, a grey suggestion appears at the cursor.
// Tab accepts it, Esc dismisses it. One small AI request per pause, never more than one every few seconds, and a request
// that is no longer needed (you kept typing) is cancelled.
const LANG: Record<string, string> = { java: 'java', python: 'python', c: 'c', cpp: 'cpp', javascript: 'js' };
const DEBOUNCE_MS = 700;
const MIN_GAP_MS = 2500;
let lastAt = 0;
const cache = new Map<string, string>();
let registered = false;

export function registerInlineAi(monaco: Monaco): void {
  if (registered) return;
  registered = true;
  for (const id of Object.keys(LANG)) {
    monaco.languages.registerInlineCompletionsProvider(id, {
      async provideInlineCompletions(model: editor.ITextModel, position: Position, _ctx: unknown, token: CancellationToken) {
        if (!getPref<boolean>(PREF.inlineAi, false)) return { items: [] };
        const line = model.getLineContent(position.lineNumber);
        const after = line.slice(position.column - 1);
        if (after.trim() && !/^[)\]};,\s]*$/.test(after)) return { items: [] }; // only at the end of a line (or before closing brackets)
        const prefix = model.getValueInRange({ startLineNumber: Math.max(1, position.lineNumber - 80), startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column });
        if (prefix.trim().length < 4) return { items: [] };
        const key = `${id}\u0000${prefix.slice(-400)}`;
        const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column);
        if (cache.has(key)) { const t = cache.get(key)!; return { items: t ? [{ insertText: t, range }] : [] }; }
        await new Promise((r) => setTimeout(r, DEBOUNCE_MS));
        if (token.isCancellationRequested) return { items: [] };
        const wait = lastAt + MIN_GAP_MS - Date.now();
        if (wait > 0) { await new Promise((r) => setTimeout(r, wait)); if (token.isCancellationRequested) return { items: [] }; }
        lastAt = Date.now();
        const suffix = model.getValueInRange({ startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: Math.min(model.getLineCount(), position.lineNumber + 30), endColumn: 1 });
        const ac = new AbortController();
        const sub = token.onCancellationRequested(() => ac.abort());
        const text = await completeCode(prefix, suffix, LANG[id], ac.signal);
        sub.dispose();
        if (cache.size > 200) cache.clear();
        cache.set(key, text);
        if (!text.trim() || token.isCancellationRequested) return { items: [] };
        return { items: [{ insertText: text, range }] };
      },
      freeInlineCompletions() { /* nothing to free */ },
      disposeInlineCompletions() { /* nothing to free */ },
    } as Parameters<Monaco['languages']['registerInlineCompletionsProvider']>[1]);
  }
}
