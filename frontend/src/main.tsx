import { createRoot } from 'react-dom/client';
import { loader } from '@monaco-editor/react';
import App from './App';
import './styles.css';
import { hydrateClientState, startClientSync } from './utils/clientSync';
// Load the code editor from ByteRush itself (copied in by scripts/copy-monaco.mjs), not from a CDN, so it works offline.
loader.config({ paths: { vs: new URL('monaco/vs', document.baseURI).href.replace(/\/$/, '') } });
// Restore browser-side data (progress, preferences, code) from the copy in ~/ByteRush-Data if this browser is missing it, then start.
void hydrateClientState().then(({ publicMode }) => {
  createRoot(document.getElementById('root')!).render(<App />);
  if (!publicMode) startClientSync();
});
