import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

// In development, serve the Monaco editor from node_modules at /monaco/vs (the build copies it into dist/monaco instead).
const MONACO = path.resolve(__dirname, 'node_modules/monaco-editor/min/vs');
const monacoDev = (): Plugin => ({
  name: 'byterush-monaco-dev',
  configureServer(server) {
    server.middlewares.use('/monaco/vs', (req, res, next) => {
      const file = path.join(MONACO, decodeURIComponent((req.url || '/').split('?')[0]));
      if (!file.startsWith(MONACO + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next();
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.ttf') ? 'font/ttf' : 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    });
  },
});
// BYTERUSH_API lets a development frontend talk to a backend on another port (default: 3001).
export default defineConfig({ plugins: [react(), monacoDev()], server: { proxy: { '/api': process.env.BYTERUSH_API || 'http://localhost:3001' } } });
