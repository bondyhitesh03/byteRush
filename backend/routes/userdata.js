// Backup and restore of everything ByteRush keeps for you, plus a server-side copy of the settings kept in the browser.
//   GET  /api/userdata/client            the browser-side state (progress, XP, preferences, playground code) saved on the server
//   PUT  /api/userdata/client { state }  save it (the app mirrors it every few seconds, so nothing is lost if the browser storage is)
//   GET  /api/userdata/backup            questions, notebook, notes, code history and projects of every language
//   POST /api/userdata/restore { backup } replace them with a backup (a safety copy of the current data is written first)
//   GET  /api/userdata/auto-backups       the automatic daily backups (desktop only)
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from '../middleware/safeRouter.js';
import { DOC_KINDS, SCOPE_LANGS, readDoc, writeDoc, lockDoc } from '../services/storage.js';
import { isPublicMode } from '../services/publicMode.js';
import { DATA_DIR } from '../services/dataDir.js';
import { createProject, exportAllProjects, listProjects, cleanProjectName } from '../services/projects.js';

const router = Router();
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const MAX_CLIENT = 2_500_000;
// Browser keys that may be mirrored and backed up. Never the AI key or the browser id.
export const CLIENT_KEY_RE = /^(algocoach|byterush)-[\w-]{1,60}$/;
const NEVER = new Set(['algocoach-gemini-key', 'algocoach-gemini-model', 'algocoach-client']);
const LANG_DOCS = DOC_KINDS.filter((k) => k !== 'client'); // kinds kept per language

export function cleanClientState(state) {
  const out = {}; let size = 0;
  if (!state || typeof state !== 'object' || Array.isArray(state)) return out;
  for (const [k, v] of Object.entries(state)) {
    if (!CLIENT_KEY_RE.test(k) || NEVER.has(k) || typeof v !== 'string') continue;
    size += k.length + v.length;
    if (size > MAX_CLIENT) break;
    out[k] = v;
  }
  return out;
}

const scopeOf = (owner, lang) => (lang === 'java' ? owner : `${owner}~${lang}`);

router.get('/client', async (req, res) => {
  const d = await readDoc(req.owner, 'client', null);
  res.json({ status: 'ok', state: cleanClientState(d?.state), savedAt: d?.savedAt ?? null });
});
router.put('/client', async (req, res) => {
  const state = cleanClientState(req.body?.state);
  await lockDoc(req.owner, 'client', () => writeDoc(req.owner, 'client', { state, savedAt: new Date().toISOString() }));
  res.json({ status: 'ok' });
});

// Everything for this owner, every language.
export async function collectBackup(owner, { withProjects = !isPublicMode() } = {}) {
  const docs = [];
  for (const lang of SCOPE_LANGS) {
    for (const kind of LANG_DOCS) {
      const data = await readDoc(scopeOf(owner, lang), kind, null);
      if (data !== null && data !== undefined) docs.push({ kind, lang, data });
    }
  }
  const client = await readDoc(owner, 'client', null);
  return {
    format: 'byterush-backup', version: 1, createdAt: new Date().toISOString(), appVersion: process.env.BYTERUSH_VERSION || '',
    docs, client: cleanClientState(client?.state), projects: withProjects ? await exportAllProjects() : [],
  };
}

router.get('/backup', async (req, res) => res.json({ status: 'ok', backup: await collectBackup(req.owner) }));

// Light checks so a broken or foreign file can't wipe your data.
export function validateBackup(b) {
  if (!b || typeof b !== 'object' || b.format !== 'byterush-backup') return "That file isn't a ByteRush backup.";
  if (b.version !== 1) return 'This backup was made by a newer ByteRush. Update ByteRush first.';
  if (!Array.isArray(b.docs)) return 'This backup is damaged (no data inside).';
  for (const d of b.docs) {
    if (!d || !LANG_DOCS.includes(d.kind) || !SCOPE_LANGS.includes(d.lang)) return 'This backup is damaged (unknown data inside).';
    const expectArray = d.kind === 'history';
    if (expectArray ? !Array.isArray(d.data) : (typeof d.data !== 'object' || d.data === null || Array.isArray(d.data))) return `This backup is damaged (${d.kind} for ${d.lang}).`;
  }
  if (b.projects !== undefined && !Array.isArray(b.projects)) return 'This backup is damaged (projects).';
  return null;
}

router.post('/restore', async (req, res) => {
  const b = req.body?.backup;
  const problem = validateBackup(b);
  if (problem) return res.status(400).json({ status: 'error', message: problem });
  // A safety copy first, so a restore can always be undone.
  let safety = '';
  if (!isPublicMode()) {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    safety = path.join(BACKUP_DIR, `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await fs.writeFile(safety, JSON.stringify(await collectBackup(req.owner)));
  }
  let docs = 0;
  for (const d of b.docs) {
    const scope = scopeOf(req.owner, d.lang);
    await lockDoc(scope, d.kind, () => writeDoc(scope, d.kind, d.data));
    docs++;
  }
  if (b.client && typeof b.client === 'object') await lockDoc(req.owner, 'client', () => writeDoc(req.owner, 'client', { state: cleanClientState(b.client), savedAt: new Date().toISOString() }));
  let projects = 0; const skipped = [];
  if (!isPublicMode() && Array.isArray(b.projects)) {
    for (const p of b.projects.slice(0, 200)) {
      if (!SCOPE_LANGS.includes(p?.lang) || !cleanProjectName(p?.name) || !Array.isArray(p.files)) continue;
      const existing = new Set((await listProjects(p.lang)).map((x) => x.name));
      let name = p.name; let i = 2;
      while (existing.has(name) && i < 50) name = cleanProjectName(`${p.name.slice(0, 48)} (restored ${i++ - 1})`) || `${Date.now()}`;
      try { await createProject(p.lang, name, p.files, p.main); projects++; } catch (e) { skipped.push(`${p.name}: ${e.message}`); }
    }
  }
  res.json({ status: 'ok', docs, projects, skipped, safetyCopy: safety ? path.basename(safety) : '' });
});

// ---- automatic daily backups (desktop / local mode) ----
export async function autoBackup(keep = 7) {
  if (isPublicMode()) return;
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    const names = (await fs.readdir(BACKUP_DIR)).filter((f) => /^auto-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    if (!names.includes(`auto-${today}.json`)) {
      const data = await collectBackup('local');
      const empty = !data.docs.length && !data.projects.length && !Object.keys(data.client).length;
      if (!empty) { await fs.writeFile(path.join(BACKUP_DIR, `auto-${today}.json.tmp`), JSON.stringify(data)); await fs.rename(path.join(BACKUP_DIR, `auto-${today}.json.tmp`), path.join(BACKUP_DIR, `auto-${today}.json`)); names.push(`auto-${today}.json`); }
    }
    for (const old of names.sort().slice(0, Math.max(0, names.length - keep))) await fs.rm(path.join(BACKUP_DIR, old), { force: true });
  } catch (e) { console.error('auto backup failed:', e.message); }
}

router.get('/auto-backups', async (_req, res) => {
  if (isPublicMode()) return res.json({ status: 'ok', items: [], folder: '' });
  const names = (await fs.readdir(BACKUP_DIR).catch(() => [])).filter((f) => /^(auto|before-restore)-[\w-]+\.json$/.test(f)).sort().reverse();
  const items = [];
  for (const n of names.slice(0, 30)) { const st = await fs.stat(path.join(BACKUP_DIR, n)); items.push({ name: n, size: st.size, createdAt: st.mtime.toISOString() }); }
  res.json({ status: 'ok', items, folder: BACKUP_DIR });
});
router.get('/auto-backups/:name', async (req, res) => {
  if (isPublicMode() || !/^(auto|before-restore)-[\w-]+\.json$/.test(req.params.name)) return res.status(404).json({ status: 'error', message: 'Not found.' });
  try { res.json({ status: 'ok', backup: JSON.parse(await fs.readFile(path.join(BACKUP_DIR, req.params.name), 'utf8')) }); }
  catch { res.status(404).json({ status: 'error', message: 'That backup could not be read.' }); }
});

export default router;
