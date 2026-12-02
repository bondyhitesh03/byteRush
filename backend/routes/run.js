import { Router } from '../middleware/safeRouter.js';
import { runProgram, runCases, supportsLanguage } from '../services/java-execution/runner.js';
import { isPublicMode } from '../services/publicMode.js';

const router = Router();
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_RUNS || 4);
let active = 0;
const running = new Map(); // runId -> AbortController, so the Stop button can end a run
const RUN_ID = /^[\w-]{8,64}$/;

// The time limit a run asked for (Settings → Running code), clamped. Public servers allow less.
export function timeLimitMs(body) {
  const max = isPublicMode() ? 10 : 30;
  const s = Number(body?.timeLimit);
  return Number.isFinite(s) && s > 0 ? Math.round(Math.min(max, Math.max(1, s)) * 1000) : undefined;
}

// Reads a run request: one source string, or a project ({ files: [{ path, content }], entry }). Returns { opts } or sends an error.
function readRun(req, res) {
  const { language, code, files, entry } = req.body ?? {};
  if (!supportsLanguage(language)) { res.status(400).json({ status: 'error', message: 'This server can run Java, C, C++, Python and JavaScript.' }); return null; }
  if (Array.isArray(files)) {
    const total = files.reduce((n, f) => n + (typeof f?.content === 'string' ? f.content.length : 0), 0);
    if (total > 400_000) { res.status(413).json({ status: 'error', message: 'The project is too big to run (400 KB of code max).' }); return null; }
    return { language, code: '', opts: { files, entry } };
  }
  if (typeof code !== 'string' || !code.trim()) { res.status(400).json({ status: 'error', message: 'The editor is empty - write some code first.' }); return null; }
  if (code.length > 50_000) { res.status(413).json({ status: 'error', message: 'Code is too long (50 KB max).' }); return null; }
  return { language, code, opts: {} };
}

// Ties a run to the request: Stop (POST /api/run/stop) or closing the connection kills the program at once.
function track(req, res) {
  const ac = new AbortController();
  const id = typeof req.body?.runId === 'string' && RUN_ID.test(req.body.runId) ? `${req.owner}:${req.body.runId}` : '';
  if (id) running.set(id, ac);
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  return { signal: ac.signal, done: () => { if (id && running.get(id) === ac) running.delete(id); } };
}

router.post('/', async (req, res) => {
  const r = readRun(req, res); if (!r) return;
  const stdin = typeof req.body?.stdin === 'string' ? req.body.stdin : '';
  if (stdin.length > 20_000) return res.status(413).json({ status: 'error', message: 'Input is too long (20,000 characters max).' });
  if (active >= MAX_CONCURRENT) return res.status(429).json({ status: 'error', message: 'The runner is busy. Try again in a moment.' });
  active++;
  const t = track(req, res);
  try { res.json(await runProgram(r.language, r.code, stdin, { ...r.opts, signal: t.signal, timeoutMs: timeLimitMs(req.body) })); }
  catch (e) { console.error(e); if (!res.headersSent) res.status(500).json({ status: 'error', message: 'Unexpected runner failure.' }); }
  finally { active--; t.done(); }
});

// POST /api/run/cases { language, code | files+entry, inputs: [...] } -> one result per input (the test-case generator uses it).
router.post('/cases', async (req, res) => {
  const r = readRun(req, res); if (!r) return;
  const inputs = Array.isArray(req.body?.inputs) ? req.body.inputs.slice(0, 25).map((x) => String(x ?? '').slice(0, 20_000)) : [];
  if (!inputs.length) return res.status(400).json({ status: 'error', message: 'Add at least one test input.' });
  if (active >= MAX_CONCURRENT) return res.status(429).json({ status: 'error', message: 'The runner is busy. Try again in a moment.' });
  active++;
  const t = track(req, res);
  try { res.json(await runCases(r.language, r.code, inputs, { ...r.opts, signal: t.signal, timeoutMs: timeLimitMs(req.body) })); }
  catch (e) { console.error(e); if (!res.headersSent) res.status(500).json({ status: 'error', message: 'Unexpected runner failure.' }); }
  finally { active--; t.done(); }
});

router.post('/stop', (req, res) => {
  const id = typeof req.body?.runId === 'string' && RUN_ID.test(req.body.runId) ? `${req.owner}:${req.body.runId}` : '';
  const ac = id && running.get(id);
  if (ac) { ac.abort(); running.delete(id); }
  res.json({ status: 'ok', stopped: Boolean(ac) });
});

export default router;
