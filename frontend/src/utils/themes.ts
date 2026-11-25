// The app's colour themes. Each one is a set of CSS colours (in styles.css, [data-palette="..."]) plus a matching code-editor theme.
import type { Monaco } from '@monaco-editor/react';

export type Palette = 'dark' | 'light' | 'slate' | 'nord' | 'sage' | 'paper' | 'mist';
export interface ThemeInfo {
  id: Palette; name: string; base: 'dark' | 'light'; blurb: string;
  swatch: { bg: string; surface: string; accent: string; text: string };
  editor?: { base: 'vs-dark' | 'vs'; bg: string; line: string; lineNo: string; select: string; text: string; kw: string; str: string; num: string; com: string; type: string; fn: string };
}

// Soft, low-saturation palettes: gentle accents, nothing neon.
export const THEMES: ThemeInfo[] = [
  { id: 'dark', name: 'Dark', base: 'dark', blurb: 'The classic ByteRush look.', swatch: { bg: '#0b0e14', surface: '#171c26', accent: '#7c8cff', text: '#e7ecf3' } },
  { id: 'light', name: 'Light', base: 'light', blurb: 'Bright and clean for daytime.', swatch: { bg: '#f5f6fb', surface: '#ffffff', accent: '#4f5bd5', text: '#1a2030' } },
  { id: 'slate', name: 'Slate', base: 'dark', blurb: 'Neutral graphite with a quiet steel-blue accent.', swatch: { bg: '#17191d', surface: '#24282e', accent: '#8aa0c4', text: '#e3e5e8' },
    editor: { base: 'vs-dark', bg: '#15171a', line: '#1e2125', lineNo: '#555c66', select: '#2f3a4d', text: '#d6d9de', kw: '8fa8d8', str: 'd6b08c', num: 'b8c99a', com: '6b737e', type: '7fbfb4', fn: 'd9cf9e' } },
  { id: 'nord', name: 'Nord', base: 'dark', blurb: 'Cool blue-grey, soft and calm.', swatch: { bg: '#262b35', surface: '#323945', accent: '#88b4c8', text: '#e5e9f0' },
    editor: { base: 'vs-dark', bg: '#232832', line: '#2b313c', lineNo: '#5d6779', select: '#3b4658', text: '#d8dee9', kw: '81a1c1', str: 'a3be8c', num: 'b48ead', com: '6b7689', type: '8fbcbb', fn: '88c0d0' } },
  { id: 'sage', name: 'Sage', base: 'dark', blurb: 'Muted green-grey, easy on the eyes.', swatch: { bg: '#1a1e1c', surface: '#262c29', accent: '#8db59a', text: '#e1e6e2' },
    editor: { base: 'vs-dark', bg: '#181b1a', line: '#202523', lineNo: '#56605a', select: '#2e3d34', text: '#d7dcd8', kw: '8fb3c6', str: 'd4b48a', num: 'c3a48f', com: '6e7871', type: '93c4a4', fn: 'c9cf9a' } },
  { id: 'paper', name: 'Paper', base: 'light', blurb: 'Warm off-white, like a notebook page.', swatch: { bg: '#f6f3ee', surface: '#fdfbf8', accent: '#5f6f94', text: '#2e2a25' },
    editor: { base: 'vs', bg: '#faf7f2', line: '#f1ede6', lineNo: '#a59e93', select: '#e2dccf', text: '#2e2a25', kw: '4d5fa3', str: '9a5a2a', num: '8a6a12', com: '8c857a', type: '2f7a6e', fn: '5c6b2a' } },
  { id: 'mist', name: 'Mist', base: 'light', blurb: 'Cool light grey with soft blue.', swatch: { bg: '#eef1f5', surface: '#fafbfd', accent: '#56709c', text: '#222833' },
    editor: { base: 'vs', bg: '#f5f7fa', line: '#eaeef3', lineNo: '#9aa3b2', select: '#d6dfeb', text: '#222833', kw: '3f5fa8', str: 'a0522d', num: '7a6a10', com: '7d8796', type: '23786e', fn: '5b6b20' } },
];
export const themeInfo = (p: Palette): ThemeInfo => THEMES.find((t) => t.id === p) ?? THEMES[0];

// Registers the editor themes once; returns the editor theme name for a palette.
let defined = false;
export function defineEditorThemes(monaco: Monaco): void {
  if (defined) return;
  defined = true;
  for (const t of THEMES) {
    const e = t.editor;
    if (!e) continue;
    monaco.editor.defineTheme(`br-${t.id}`, {
      base: e.base, inherit: true,
      rules: [
        { token: 'keyword', foreground: e.kw }, { token: 'string', foreground: e.str }, { token: 'number', foreground: e.num },
        { token: 'comment', foreground: e.com, fontStyle: 'italic' }, { token: 'type', foreground: e.type }, { token: 'type.identifier', foreground: e.type },
        { token: 'identifier.function', foreground: e.fn },
      ],
      colors: { 'editor.background': e.bg, 'editor.foreground': e.text, 'editor.lineHighlightBackground': e.line, 'editorLineNumber.foreground': e.lineNo,
        'editor.selectionBackground': e.select, 'editorGutter.background': e.bg, 'minimap.background': e.bg },
    });
  }
}
export const editorThemeFor = (p: Palette, base: 'dark' | 'light'): string => (themeInfo(p).editor ? `br-${p}` : base === 'light' ? 'light' : 'vs-dark');
