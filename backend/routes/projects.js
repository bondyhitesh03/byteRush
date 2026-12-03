import { Router } from '../middleware/safeRouter.js';
import { isPublicMode } from '../services/publicMode.js';
import { createProject, deletePath, deleteProject, getProject, importFiles, listProjects, makeFolder, movePath, saveFile, searchProject, updateProject } from '../services/projects.js';

// Multi-file projects for the language in the x-language header. Local (desktop) mode only.
const router = Router();
router.use((_req, res, next) => (isPublicMode()
  ? res.status(403).json({ status: 'error', code: 'public_mode', message: 'Projects with several files are available in the desktop app.' }) : next()));

// Errors thrown by the projects service carry a friendly message and an HTTP status.
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    if (e?.expose) return res.status(e.status || 400).json({ status: 'error', message: e.message });
    console.error('projects:', e?.message);
    res.status(e?.status && e.status < 500 ? e.status : 500).json({ status: 'error', message: e?.code === 'ENOSPC' ? 'Your disk is full.' : 'Could not change the project files.' });
  }
};
const str = (v) => (typeof v === 'string' ? v : '');

router.get('/', handle(async (req, res) => res.json({ status: 'ok', items: await listProjects(req.language) })));
router.post('/', handle(async (req, res) => {
  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  res.json({ status: 'ok', project: await createProject(req.language, str(req.body?.name), files, str(req.body?.main)) });
}));
router.get('/:name', handle(async (req, res) => res.json({ status: 'ok', project: await getProject(req.language, req.params.name) })));
router.patch('/:name', handle(async (req, res) => {
  const patch = {};
  if (typeof req.body?.newName === 'string') patch.newName = req.body.newName;
  if (typeof req.body?.main === 'string') patch.main = req.body.main;
  res.json({ status: 'ok', project: await updateProject(req.language, req.params.name, patch) });
}));
router.delete('/:name', handle(async (req, res) => { await deleteProject(req.language, req.params.name); res.json({ status: 'ok' }); }));

router.put('/:name/file', handle(async (req, res) => res.json({ status: 'ok', file: await saveFile(req.language, req.params.name, str(req.body?.path), req.body?.content) })));
router.delete('/:name/file', handle(async (req, res) => { await deletePath(req.language, req.params.name, str(req.query.path)); res.json({ status: 'ok' }); }));
router.post('/:name/folder', handle(async (req, res) => res.json({ status: 'ok', path: await makeFolder(req.language, req.params.name, str(req.body?.path)) })));
router.post('/:name/move', handle(async (req, res) => res.json({ status: 'ok', path: await movePath(req.language, req.params.name, str(req.body?.from), str(req.body?.to)) })));
router.post('/:name/import', handle(async (req, res) => {
  const n = await importFiles(req.language, req.params.name, req.body?.files);
  res.json({ status: 'ok', imported: n, project: await getProject(req.language, req.params.name) });
}));
router.get('/:name/search', handle(async (req, res) => {
  const q = str(req.query.q);
  if (!q || q.length > 200) return res.status(400).json({ status: 'error', message: 'Type something to search for (200 characters max).' });
  res.json({ status: 'ok', matches: await searchProject(req.language, req.params.name, q, { regex: req.query.regex === '1', caseSensitive: req.query.case === '1' }) });
}));

export default router;
