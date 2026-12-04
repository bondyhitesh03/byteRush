import 'dotenv/config'; // must stay first so env vars are loaded before other modules read them
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import runRoute from './routes/run.js';
import questionRoute from './routes/question.js';
import settingsRoute from './routes/settings.js';
import historyRoute from './routes/history.js';
import analyzeRoute from './routes/analyze.js';
import practiceRoute from './routes/practice.js';
import tutorRoute from './routes/tutor.js';
import notebookRoute from './routes/notebook.js';
import notesRoute from './routes/notes.js';
import translateRoute from './routes/translate.js';
import updateRoute from './routes/update.js';
import snapshotsRoute from './routes/snapshots.js';
import projectsRoute from './routes/projects.js';
import userdataRoute, { autoBackup } from './routes/userdata.js';
import debugRoute from './routes/debug.js';
import aiRoute from './routes/ai.js';
import gitRoute from './routes/git.js';
import intelRoute from './routes/intel.js';
import terminalRoute from './routes/terminal.js';
import { aiConfig } from './services/ai/client.js';
import { isPublicMode } from './services/publicMode.js';
import { cleanupOld, isPersistent, storageDriver } from './services/storage.js';
import { runnerMode } from './services/java-execution/runner.js';
import { localInfo } from './services/java-execution/local.js';
import { rateLimit } from './middleware/rateLimit.js';
import { requestContext } from './middleware/requestContext.js';

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1); // only behind a proxy/tunnel
const origins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: origins }));
// On your own computer the server only answers requests addressed to localhost. This blocks "DNS rebinding", where a website
// makes its own domain point at 127.0.0.1 to read your ByteRush data or run code. Servers (HOST=0.0.0.0 / public mode) skip it.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const extraHosts = (process.env.ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
if (!isPublicMode() && (process.env.HOST || '127.0.0.1') === '127.0.0.1') {
  app.use((req, res, next) => {
    const h = String(req.headers.host || '').toLowerCase();
    if (LOCAL_HOST.test(h) || extraHosts.includes(h)) return next();
    res.status(421).json({ status: 'error', message: 'ByteRush only answers on localhost.' });
  });
}
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
  // FRAME_ANCESTORS lets the download website show the online demo in a frame; everywhere else framing is blocked.
  if (process.env.FRAME_ANCESTORS) res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${process.env.FRAME_ANCESTORS}`);
  else res.setHeader('X-Frame-Options', 'DENY');
  next();
});
app.use('/api/question/read-image', express.json({ limit: '6mb' })); // photos are bigger than normal requests
app.use('/api/userdata/restore', express.json({ limit: '60mb' })); // a full backup
app.use(['/api/userdata/client', '/api/projects', '/api/run', '/api/ai', '/api/debug'], express.json({ limit: '4mb' })); // projects with several files
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => res.json(isPublicMode()
  ? { ok: true, app: 'ByteRush', publicMode: true, persistent: isPersistent() }
  : { ok: true, app: 'ByteRush', publicMode: false, persistent: true, canQuit: process.env.BYTERUSH_LAUNCHER === '1', ai: { provider: aiConfig().name, model: aiConfig().model, ready: aiConfig().ready } }));

// POST /api/app/quit  stops the background server ("Stop ByteRush" in Settings). Only for a server a launcher started in the
// background, and only from ByteRush's own page: the custom header can't be sent by other websites without a CORS check.
if (process.env.BYTERUSH_LAUNCHER === '1' && !isPublicMode()) {
  app.post('/api/app/quit', (req, res) => {
    const origin = req.get('origin');
    if (req.get('x-byterush') !== 'quit' || (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return res.status(403).json({ status: 'error', message: 'Not allowed.' });
    res.json({ status: 'ok' });
    setTimeout(() => {
      try { if (process.env.BYTERUSH_DATA) fs.rmSync(path.join(process.env.BYTERUSH_DATA, 'byterush.pid'), { force: true }); } catch { /* fine */ }
      process.exit(0);
    }, 300);
  });
}

if (isPublicMode()) {
  app.use('/api', rateLimit({ windowMs: 60_000, max: 300 }));
  // Code execution and AI calls are the expensive ones.
  app.use(['/api/run', '/api/grade', '/api/question', '/api/analyze', '/api/translate', '/api/coach', '/api/trace', '/api/compare', '/api/settings/test', '/api/notebook/:id/analyze', '/api/notebook/:id/similar', '/api/ai/ask', '/api/ai/review', '/api/ai/tests'], rateLimit({ windowMs: 60_000, max: 20 }));
  app.use('/api/ai/complete', rateLimit({ windowMs: 60_000, max: 40 })); // inline completion asks more often, but is small
  const cleanup = () => { void cleanupOld(30); };
  cleanup();
  setInterval(cleanup, 24 * 3600 * 1000).unref();
}
app.use('/api', requestContext);

app.use('/api/run', runRoute);
app.use('/api/question', questionRoute);
app.use('/api/settings', settingsRoute);
app.use('/api/history', historyRoute);
app.use('/api/notebook', notebookRoute);
app.use('/api/notes', notesRoute);
app.use('/api/analyze', analyzeRoute);
app.use('/api/translate', translateRoute);
app.use('/api/update', updateRoute);
app.use('/api/snapshots', snapshotsRoute);
app.use('/api/projects', projectsRoute);
app.use('/api/userdata', userdataRoute);
app.use('/api/debug', debugRoute);
app.use('/api/ai', aiRoute);
app.use('/api/git', gitRoute);
app.use('/api/intel', intelRoute);
app.use('/api/terminal', terminalRoute);
app.use('/api', practiceRoute);
app.use('/api', tutorRoute);

// If the frontend was built (npm run build in frontend/), serve it from here so one process is enough.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend', 'dist');
if (fs.existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist));
  app.get('*', (req, res) => (req.path.startsWith('/api') ? res.status(404).json({ status: 'error', message: 'Not found' }) : res.sendFile(path.join(dist, 'index.html'))));
}

app.use((err, _req, res, _next) => { // malformed JSON, storage problems, anything unexpected
  if (err.code === 'storage') return res.status(503).json({ status: 'error', code: 'storage', message: 'Saving is unavailable right now. Please try again in a moment.' });
  if (!err.status || err.status >= 500) console.error('Unhandled error:', err.message);
  res.status(err.status && err.status < 500 ? err.status : 500).json({ status: 'error', message: err.status && err.status < 500 ? 'Bad request.' : 'Something went wrong on the server.' });
});
process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e?.message ?? e));
// A copy of your data every day, kept for a week (~/ByteRush-Data/backups). Local mode only.
if (!isPublicMode()) { setTimeout(() => void autoBackup(), 15_000).unref(); setInterval(() => void autoBackup(), 6 * 3600 * 1000).unref(); }

// Localhost only by default. On a server behind a reverse proxy set HOST=0.0.0.0.
const host = process.env.HOST || '127.0.0.1';
app.listen(process.env.PORT || 3001, host, () => {
  console.log(`ByteRush backend on ${host}:${process.env.PORT || 3001}${isPublicMode() ? ' (PUBLIC MODE)' : ''}`);
  console.log(`Java runner: ${runnerMode()}${runnerMode() === 'local' ? ' ' + JSON.stringify(localInfo()) : ''} | storage: ${storageDriver()}${isPersistent() ? '' : ' (temporary: resets when the host restarts)'}`);
});
