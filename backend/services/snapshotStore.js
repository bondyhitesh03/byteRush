// Code history: automatic and named checkpoints of an editor's code, per language. One document per owner and language.
// "key" says which editor a checkpoint belongs to: "playground", "project:<name>:<path>", "notebook:<id>", ...
import { randomUUID } from 'node:crypto';
import { locked, readDoc, writeDoc } from './storage.js';

const KIND = 'snapshots';
export const MAX_AUTO_PER_KEY = 40;
export const MAX_NAMED_PER_KEY = 50;
export const MAX_TOTAL = 800;
export const MAX_CODE = 60_000;
export const KEY_RE = /^[\w:./ +()-]{1,240}$/;
const REASONS = ['run', 'interval', 'restore', 'manual', 'ai', 'format', 'recover'];

const load = async (scope) => { const d = await readDoc(scope, KIND, null); return Array.isArray(d?.items) ? d.items.filter((s) => s && typeof s.code === 'string' && KEY_RE.test(s.key)) : []; };
const save = (scope, items) => writeDoc(scope, KIND, { items });
const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export const summary = (s) => ({ id: s.id, key: s.key, name: s.name, auto: s.auto, reason: s.reason, createdAt: s.createdAt, size: s.code.length, lines: s.code.split('\n').length });
export const listSnapshots = async (scope, key) => (await load(scope)).filter((s) => !key || s.key === key);
export const getSnapshot = async (scope, id) => (await load(scope)).find((s) => s.id === id) || null;

// Returns { snapshot, skipped } or { error }. An automatic checkpoint identical to the newest one for that editor is skipped.
async function addSnapshot_(scope, { key, code, name, reason }) {
  if (!KEY_RE.test(String(key ?? ''))) return { error: 'Bad editor key.' };
  if (typeof code !== 'string') return { error: 'No code to save.' };
  if (code.length > MAX_CODE) return { error: `That code is too long to keep in history (${MAX_CODE.toLocaleString('en-US')} characters max).`, status: 413 };
  const items = await load(scope);
  const clean = cleanName(name);
  const auto = !clean;
  const mine = items.filter((s) => s.key === key);
  const newest = mine[0];
  if (auto && newest && newest.code === code) return { snapshot: newest, skipped: true };
  if (!auto && mine.filter((s) => !s.auto).length >= MAX_NAMED_PER_KEY) return { error: `You can keep up to ${MAX_NAMED_PER_KEY} named checkpoints per file. Delete some first.`, status: 409 };
  const snap = { id: randomUUID(), key, name: clean, auto, reason: REASONS.includes(reason) ? reason : (auto ? 'interval' : 'manual'), code, createdAt: new Date().toISOString() };
  let next = [snap, ...items];
  // Keep the newest automatic checkpoints per editor; named ones stay until you delete them.
  let autos = 0;
  next = next.filter((s) => s.key !== key || !s.auto || ++autos <= MAX_AUTO_PER_KEY);
  if (next.length > MAX_TOTAL) { // drop the oldest automatic checkpoints of any editor
    const drop = new Set(next.filter((s) => s.auto).slice(-(next.length - MAX_TOTAL)).map((s) => s.id));
    next = next.filter((s) => !drop.has(s.id));
  }
  await save(scope, next);
  return { snapshot: snap, skipped: false };
}
async function renameSnapshot_(scope, id, name) {
  const items = await load(scope);
  const s = items.find((x) => x.id === id);
  if (!s) return { error: 'That checkpoint no longer exists.', status: 404 };
  const clean = cleanName(name);
  s.name = clean; s.auto = !clean;
  await save(scope, items);
  return { snapshot: s };
}
async function deleteSnapshot_(scope, id) {
  const items = await load(scope);
  const next = items.filter((s) => s.id !== id);
  await save(scope, next);
  return next.length !== items.length;
}
export const addSnapshot = locked(KIND, addSnapshot_);
export const renameSnapshot = locked(KIND, renameSnapshot_);
export const deleteSnapshot = locked(KIND, deleteSnapshot_);
