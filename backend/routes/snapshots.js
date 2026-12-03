import { Router } from '../middleware/safeRouter.js';
import { addSnapshot, deleteSnapshot, getSnapshot, listSnapshots, renameSnapshot, summary, KEY_RE } from '../services/snapshotStore.js';

// Code history: GET ?key= (list), GET /:id (with code), POST { key, code, name?, reason } , PATCH /:id { name }, DELETE /:id
const router = Router();
const bad = (res, message, http = 400) => res.status(http).json({ status: 'error', message });

router.get('/', async (req, res) => {
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  if (key && !KEY_RE.test(key)) return bad(res, 'Bad editor key.');
  res.json({ status: 'ok', items: (await listSnapshots(req.scope, key)).map(summary) });
});
router.get('/:id', async (req, res) => {
  const s = await getSnapshot(req.scope, req.params.id);
  s ? res.json({ status: 'ok', snapshot: s }) : bad(res, 'That checkpoint no longer exists.', 404);
});
router.post('/', async (req, res) => {
  const r = await addSnapshot(req.scope, req.body ?? {});
  r.error ? bad(res, r.error, r.status) : res.json({ status: 'ok', snapshot: summary(r.snapshot), skipped: r.skipped });
});
router.patch('/:id', async (req, res) => {
  const r = await renameSnapshot(req.scope, req.params.id, req.body?.name);
  r.error ? bad(res, r.error, r.status) : res.json({ status: 'ok', snapshot: summary(r.snapshot) });
});
router.delete('/:id', async (req, res) => { await deleteSnapshot(req.scope, req.params.id); res.json({ status: 'ok' }); });

export default router;
