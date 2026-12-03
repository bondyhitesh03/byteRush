// Multi-file projects, stored as real folders on this computer: ~/ByteRush-Data/projects/<language>/<project>/...
// Real files mean Git and the terminal work on them too. Only in local (desktop) mode: a public server never touches its disk for visitors.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './dataDir.js';
import { safeRelPath } from './java-execution/workspace.js';
import { SCOPE_LANGS } from './storage.js';

export const ROOT = path.join(DATA_DIR, 'projects');
export const MAX_PROJECTS = 100;
export const MAX_FILE = 300_000;
export const MAX_PROJECT_FILES = 300;
export const MAX_PROJECT_BYTES = 3_000_000;
const META = '.byterush.json';
const HIDDEN = new Set([META, '.git', 'node_modules', '__pycache__', '.DS_Store', 'main', 'main.exe', 'a.out']);
const NAME_RE = /^[\w][\w .()+-]{0,59}$/;
const TEXT_EXT = /\.(java|py|c|h|cc|cpp|cxx|hpp|hh|js|mjs|cjs|json|txt|md|csv|in|out|html|css|xml|yml|yaml|toml|ini|cfg|sh|gitignore|properties|sql)$/i;

export const cleanProjectName = (n) => { const s = String(n ?? '').replace(/\s+/g, ' ').trim(); return NAME_RE.test(s) && !/[. ]$/.test(s) ? s : null; };
const langDir = (lang) => { if (!SCOPE_LANGS.includes(lang)) throw Object.assign(new Error('bad language'), { status: 400 }); return path.join(ROOT, lang); };
export const projectDir = (lang, name) => { const n = cleanProjectName(name); if (!n) throw Object.assign(new Error('That project name is not valid.'), { status: 400, expose: true }); return path.join(langDir(lang), n); };
const err = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });

// Resolves a relative path inside a project and refuses anything that leaves it (.., absolute paths, symbolic links).
async function inside(dir, rel, { mustExist = false } = {}) {
  const p = safeRelPath(rel);
  if (!p) throw err(`"${String(rel ?? '').slice(0, 80)}" is not a valid file name. Use letters, digits, spaces, . _ - and / for folders.`);
  if (p.split('/').some((s) => s === '.git' || s === META)) throw err('That name is reserved.');
  const full = path.join(dir, ...p.split('/'));
  if (!full.startsWith(dir + path.sep)) throw err('That path is outside the project.');
  // No part of the path may be a symbolic link (it could point anywhere on the computer).
  let cur = dir;
  for (const seg of p.split('/')) {
    cur = path.join(cur, seg);
    const st = await fs.lstat(cur).catch(() => null);
    if (!st) { if (mustExist) throw err(`"${p}" does not exist.`, 404); break; }
    if (st.isSymbolicLink()) throw err('Symbolic links are not supported in projects.');
  }
  return { rel: p, full };
}

async function readMeta(dir) { try { return JSON.parse(await fs.readFile(path.join(dir, META), 'utf8')); } catch { return {}; } }
const writeMeta = (dir, m) => fs.writeFile(path.join(dir, META), JSON.stringify(m, null, 2));

// Every file and folder of a project (text files with their content), skipping build output and Git internals.
async function walk(dir) {
  const files = []; const folders = []; let bytes = 0;
  async function go(sub) {
    const entries = await fs.readdir(path.join(dir, sub), { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (HIDDEN.has(e.name) || e.isSymbolicLink()) continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) { folders.push(rel); if (folders.length < 200) await go(rel); continue; }
      if (!e.isFile() || files.length >= MAX_PROJECT_FILES) continue;
      const st = await fs.stat(path.join(dir, rel));
      const text = TEXT_EXT.test(e.name) || !/\.[^/.]+$/.test(e.name);
      if (!text || st.size > MAX_FILE || bytes + st.size > MAX_PROJECT_BYTES) { files.push({ path: rel, size: st.size, binary: true }); continue; }
      const content = await fs.readFile(path.join(dir, rel), 'utf8');
      if (content.includes('\u0000')) { files.push({ path: rel, size: st.size, binary: true }); continue; }
      bytes += st.size;
      files.push({ path: rel, size: st.size, content, mtime: st.mtime.toISOString() });
    }
  }
  await go('');
  return { files, folders };
}

export async function listProjects(lang) {
  const base = langDir(lang);
  const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() || !cleanProjectName(e.name)) continue;
    const dir = path.join(base, e.name);
    const meta = await readMeta(dir);
    const st = await fs.stat(dir);
    out.push({ name: e.name, main: meta.main || '', createdAt: meta.createdAt || st.birthtime.toISOString(), updatedAt: meta.updatedAt || st.mtime.toISOString(), git: Boolean(await fs.stat(path.join(dir, '.git')).catch(() => null)) });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(lang, name) {
  const dir = projectDir(lang, name);
  if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) throw err('That project no longer exists.', 404);
  const meta = await readMeta(dir);
  const { files, folders } = await walk(dir);
  const main = meta.main && files.some((f) => f.path === meta.main) ? meta.main : (files.find((f) => !f.binary)?.path ?? '');
  return { name: path.basename(dir), main, files, folders, git: Boolean(await fs.stat(path.join(dir, '.git')).catch(() => null)) };
}

const touch = async (dir, patch = {}) => writeMeta(dir, { ...(await readMeta(dir)), ...patch, updatedAt: new Date().toISOString() });

export async function createProject(lang, name, files = [], main = '') {
  const dir = projectDir(lang, name);
  await fs.mkdir(langDir(lang), { recursive: true });
  if ((await listProjects(lang)).length >= MAX_PROJECTS) throw err(`You can have up to ${MAX_PROJECTS} projects per language.`, 409);
  try { await fs.mkdir(dir); } catch (e) { if (e.code === 'EEXIST') throw err('A project with that name already exists.', 409); throw e; }
  try {
    await importFiles(lang, name, files, { skipTouch: true });
    const now = new Date().toISOString();
    await writeMeta(dir, { main: safeRelPath(main) || files[0]?.path || '', createdAt: now, updatedAt: now });
  } catch (e) { await fs.rm(dir, { recursive: true, force: true }); throw e; }
  return getProject(lang, name);
}

export async function importFiles(lang, name, files, { skipTouch = false } = {}) {
  const dir = projectDir(lang, name);
  if (!Array.isArray(files)) throw err('No files to import.');
  if (files.length > MAX_PROJECT_FILES) throw err(`A project can have up to ${MAX_PROJECT_FILES} files.`);
  let total = 0;
  const ready = [];
  for (const f of files) {
    if (typeof f?.content !== 'string') continue;
    if (f.content.length > MAX_FILE) throw err(`"${String(f.path).slice(0, 80)}" is too big (300 KB per file max).`, 413);
    total += f.content.length;
    if (total > MAX_PROJECT_BYTES) throw err('That is too much code for one project (3 MB max).', 413);
    ready.push({ ...(await inside(dir, f.path)), content: f.content });
  }
  for (const f of ready) { await fs.mkdir(path.dirname(f.full), { recursive: true }); await fs.writeFile(f.full, f.content); }
  if (!skipTouch) await touch(dir);
  return ready.length;
}

export async function saveFile(lang, name, rel, content) {
  const dir = projectDir(lang, name);
  if (typeof content !== 'string') throw err('No content to save.');
  if (content.length > MAX_FILE) throw err('That file is too big (300 KB max).', 413);
  const { full, rel: p } = await inside(dir, rel);
  const st = await fs.stat(full).catch(() => null);
  if (st?.isDirectory()) throw err(`"${p}" is a folder.`);
  if (!st && (await walk(dir)).files.length >= MAX_PROJECT_FILES) throw err(`A project can have up to ${MAX_PROJECT_FILES} files.`, 409);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full + '.br-tmp', content);
  await fs.rename(full + '.br-tmp', full);
  await touch(dir);
  return { path: p, size: Buffer.byteLength(content), mtime: new Date().toISOString() };
}

export async function makeFolder(lang, name, rel) {
  const dir = projectDir(lang, name);
  const { full, rel: p } = await inside(dir, rel);
  await fs.mkdir(full, { recursive: true });
  await touch(dir);
  return p;
}

export async function movePath(lang, name, from, to) {
  const dir = projectDir(lang, name);
  const a = await inside(dir, from, { mustExist: true });
  const b = await inside(dir, to);
  if (a.rel === b.rel) return b.rel;
  if ((b.rel + '/').startsWith(a.rel + '/')) throw err("A folder can't be moved inside itself.");
  if (await fs.lstat(b.full).catch(() => null)) throw err(`"${b.rel}" already exists.`, 409);
  await fs.mkdir(path.dirname(b.full), { recursive: true });
  await fs.rename(a.full, b.full);
  const meta = await readMeta(dir);
  if (meta.main && (meta.main === a.rel || meta.main.startsWith(a.rel + '/'))) meta.main = b.rel + meta.main.slice(a.rel.length);
  await touch(dir, { main: meta.main });
  return b.rel;
}

export async function deletePath(lang, name, rel) {
  const dir = projectDir(lang, name);
  const { full } = await inside(dir, rel, { mustExist: true });
  await fs.rm(full, { recursive: true, force: true });
  await touch(dir);
}

export async function updateProject(lang, name, { newName, main }) {
  let dir = projectDir(lang, name);
  if (!(await fs.stat(dir).catch(() => null))) throw err('That project no longer exists.', 404);
  if (main !== undefined) { const m = safeRelPath(main); if (!m) throw err('Pick a valid main file.'); await touch(dir, { main: m }); }
  if (newName !== undefined && newName !== name) {
    const to = projectDir(lang, newName);
    if (await fs.stat(to).catch(() => null)) throw err('A project with that name already exists.', 409);
    await fs.rename(dir, to); dir = to;
  }
  return getProject(lang, path.basename(dir));
}

export async function deleteProject(lang, name) {
  const dir = projectDir(lang, name);
  await fs.rm(dir, { recursive: true, force: true });
}

// Search across files: plain text (case-insensitive) or a regular expression. At most 300 matches.
export async function searchProject(lang, name, query, { regex = false, caseSensitive = false } = {}) {
  const { files } = await getProject(lang, name);
  let re;
  try { re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi'); } catch { throw err('That regular expression is not valid.'); }
  const out = [];
  for (const f of files) {
    if (f.binary) continue;
    const lines = f.content.split('\n');
    for (let i = 0; i < lines.length && out.length < 300; i++) {
      re.lastIndex = 0;
      const m = re.exec(lines[i]);
      if (m) out.push({ path: f.path, line: i + 1, column: m.index + 1, text: lines[i].slice(0, 300) });
    }
  }
  return out;
}

// For backups: every project of every language with its text files.
export async function exportAllProjects() {
  const out = [];
  for (const lang of SCOPE_LANGS) {
    for (const p of await listProjects(lang).catch(() => [])) {
      const full = await getProject(lang, p.name).catch(() => null);
      if (full) out.push({ lang, name: full.name, main: full.main, files: full.files.filter((f) => !f.binary).map((f) => ({ path: f.path, content: f.content })) });
    }
  }
  return out;
}
