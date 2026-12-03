import { Router } from '../middleware/safeRouter.js';
import { isPublicMode } from '../services/publicMode.js';
import { command, debugSupport, getSession, recordTrace, startSession, stopSession, waitFor } from '../services/debug/manager.js';

// The debugger (desktop / local mode only: it runs programs on this computer and keeps them paused).
//   GET    /api/debug/support                 which languages can be debugged here
//   POST   /api/debug          { language, code | files+entry, stdin, breakpoints: { file: [lines] }, stopOnEntry }
//   GET    /api/debug/:id?v=VERSION&out=OFFSET  waits until something changes (long poll), then returns the state
//   POST   /api/debug/:id/cmd  { op: continue|next|stepIn|stepOut|pause|breakpoints, file, lines }
//   GET    /api/debug/:id/vars?ref=R  |  /api/debug/:id/scopes?frame=N
//   DELETE /api/debug/:id
const router = Router();
router.use((_req, res, next) => (isPublicMode()
  ? res.status(403).json({ status: 'error', code: 'public_mode', message: 'The debugger is available in the desktop app.' }) : next()));
const bad = (res, message, http = 400) => res.status(http).json({ status: 'error', message });

router.get('/support', (_req, res) => res.json({ status: 'ok', support: debugSupport() }));

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const stdin = typeof b.stdin === 'string' ? b.stdin.slice(0, 20_000) : '';
  if (typeof b.code === 'string' && b.code.length > 50_000) return bad(res, 'Code is too long (50 KB max).', 413);
  const r = await startSession({ owner: req.owner, lang: b.language, code: b.code, files: b.files, entry: b.entry, stdin, breakpoints: b.breakpoints, stopOnEntry: b.stopOnEntry === true });
  if (r.compile) return res.json({ status: 'ok', compile: r.compile });
  if (r.error) return bad(res, r.error);
  res.json({ status: 'ok', state: r.session.state(0) });
});

// POST /api/debug/record { language, code | files+entry, stdin, maxSteps }  ->  a dry-run table recorded by the real debugger
router.post('/record', async (req, res) => {
  const b = req.body ?? {};
  if (typeof b.code === 'string' && b.code.length > 50_000) return bad(res, 'Code is too long (50 KB max).', 413);
  const r = await recordTrace({ owner: req.owner, lang: b.language, code: b.code, files: b.files, entry: b.entry, stdin: typeof b.stdin === 'string' ? b.stdin.slice(0, 20_000) : '', maxSteps: b.maxSteps });
  if (r.compile) return res.json({ status: 'ok', compile: r.compile });
  if (r.error) return bad(res, r.error);
  res.json({ status: 'ok', trace: r.trace });
});

router.get('/:id', async (req, res) => {
  const s = getSession(req.params.id, req.owner);
  if (!s) return bad(res, 'That debug session has ended.', 404);
  const v = Number(req.query.v); const out = Number(req.query.out) || 0;
  if (Number.isFinite(v) && s.version <= v && s.outputDropped + s.output.length <= out) await waitFor(s, v, 20_000);
  res.json({ status: 'ok', state: s.state(out) });
});

router.post('/:id/cmd', (req, res) => {
  const s = getSession(req.params.id, req.owner);
  if (!s) return bad(res, 'That debug session has ended.', 404);
  const r = command(s, String(req.body?.op ?? ''), req.body ?? {});
  r.error ? bad(res, r.error, 409) : res.json({ status: 'ok' });
});

router.get('/:id/vars', async (req, res) => {
  const s = getSession(req.params.id, req.owner);
  if (!s) return bad(res, 'That debug session has ended.', 404);
  const ref = String(req.query.ref ?? '');
  if (!/^\d{1,9}$/.test(ref)) return bad(res, 'Bad reference.');
  res.json({ status: 'ok', vars: (await s.ask('vars', ref)) ?? [] });
});
router.get('/:id/scopes', async (req, res) => {
  const s = getSession(req.params.id, req.owner);
  if (!s) return bad(res, 'That debug session has ended.', 404);
  const frame = Number(req.query.frame);
  if (!Number.isInteger(frame) || frame < 0 || frame > 200) return bad(res, 'Bad frame.');
  res.json({ status: 'ok', scopes: (await s.ask('scopes', frame)) ?? [] });
});

router.delete('/:id', (req, res) => { stopSession(req.params.id, req.owner); res.json({ status: 'ok' }); });

export default router;
