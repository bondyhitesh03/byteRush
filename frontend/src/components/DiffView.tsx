import { DiffEditor } from '@monaco-editor/react';
import { useEffect, useState } from 'react';
import { usePalette } from '../hooks/useTheme';
import { defineEditorThemes, editorThemeFor } from '../utils/themes';

// Two versions of some code side by side (or inline on narrow screens), changes highlighted. Read-only: applying is always a button.
export default function DiffView({ original, modified, language, theme, height = '46vh', labels }: { original: string; modified: string; language: string; theme: 'dark' | 'light'; height?: string; labels?: [string, string] }) {
  const palette = usePalette();
  const [narrow, setNarrow] = useState(() => window.innerWidth < 900);
  useEffect(() => { const f = () => setNarrow(window.innerWidth < 900); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const same = original === modified;
  return (
    <div className="diffview">
      {labels && <div className="diff-labels"><span>− {labels[0]}</span><span>+ {labels[1]}</span></div>}
      {same ? <p className="muted diff-same">No differences.</p> : (
        <div style={{ height }}>
          <DiffEditor height="100%" language={language} original={original} modified={modified} theme={editorThemeFor(palette, theme)}
            beforeMount={(monaco) => defineEditorThemes(monaco)}
            options={{ readOnly: true, originalEditable: false, renderSideBySide: !narrow, minimap: { enabled: false }, scrollBeyondLastLine: false, automaticLayout: true, fontSize: 13, renderOverviewRuler: false, diffWordWrap: 'on' }} />
        </div>
      )}
    </div>
  );
}

// Lines added / removed, for short summaries ("+3 −1").
export function diffStats(a: string, b: string): { added: number; removed: number } {
  const x = a.split('\n'); const y = b.split('\n');
  if (x.length * y.length > 4_000_000) return { added: y.length, removed: x.length };
  // Longest common subsequence length (small inputs only: code in an editor).
  let prev = new Uint16Array(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Uint16Array(y.length + 1);
    for (let j = 1; j <= y.length; j++) cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  const common = prev[y.length];
  return { added: y.length - common, removed: x.length - common };
}
