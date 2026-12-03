// User data: concurrent saves are never lost, code history, projects, backup and restore round trip, the browser-state mirror
// never stores the AI key, and the local server refuses other hosts.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { startServer } from './helpers.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('20 notebook questions saved at the same time are all kept (no lost updates)', async () => {
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => srv.call('POST', '/api/notebook', { question: `Question number ${i}`, code: '', stdin: '' })));
  assert.ok(rs.every((r) => r.status === 'ok'));
  const list = await srv.call('GET', '/api/notebook');
  assert.equal(list.items.length, 20);
  assert.deepEqual([...new Set(list.items.map((n) => n.number))].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('notes in different languages stay separate', async () => {
  await srv.call('POST', '/api/notes', { title: 'py note', body: 'x', code: '', stdin: '' }, { 'x-language': 'python' });
  const java = await srv.call('GET', '/api/notes');
  const py = await srv.call('GET', '/api/notes', undefined, { 'x-language': 'python' });
  assert.equal(java.items.length, 0); assert.equal(py.items.length, 1);
});

test('code history: identical automatic checkpoints are skipped, named ones kept', async () => {
  const a = await srv.call('POST', '/api/snapshots', { key: 'playground', code: 'v1', reason: 'run' });
  const b = await srv.call('POST', '/api/snapshots', { key: 'playground', code: 'v1', reason: 'run' });
  assert.equal(b.skipped, true); assert.equal(a.snapshot.id, b.snapshot.id);
  await srv.call('POST', '/api/snapshots', { key: 'playground', code: 'v1', name: 'works' });
  const list = await srv.call('GET', '/api/snapshots?key=playground');
  assert.equal(list.items.length, 2);
  const full = await srv.call('GET', `/api/snapshots/${list.items[0].id}`);
  assert.equal(full.snapshot.code, 'v1');
});

test('projects: create, move, search, and refuse escaping paths', async () => {
  const H = { 'x-language': 'python' };
  const c = await srv.call('POST', '/api/projects', { name: 'Demo', main: 'main.py', files: [{ path: 'main.py', content: 'import util\n' }, { path: 'pkg/util.py', content: 'X = 1\n' }] }, H);
  assert.equal(c.status, 'ok', JSON.stringify(c));
  assert.equal((await srv.call('POST', '/api/projects/Demo/move', { from: 'pkg', to: 'lib/pkg' }, H)).path, 'lib/pkg');
  const s = await srv.call('GET', '/api/projects/Demo/search?q=X%20%3D', undefined, H);
  assert.equal(s.matches[0].path, 'lib/pkg/util.py');
  for (const bad of ['../x.py', '/etc/passwd', 'a/../../b.py', '.git/config']) {
    const r = await srv.call('PUT', '/api/projects/Demo/file', { path: bad, content: 'x' }, H);
    assert.equal(r.status, 'error', bad);
  }
  const dup = await srv.call('POST', '/api/projects', { name: 'Demo', files: [] }, H);
  assert.equal(dup.http, 409);
});

test('browser-state mirror keeps progress but never the AI key or browser id', async () => {
  await srv.call('PUT', '/api/userdata/client', { state: { 'algocoach-progress': '{"xp":12}', 'algocoach-gemini-key': 'SECRET-KEY-123456789012345', 'algocoach-client': 'id', 'other-app': 'x' } });
  const r = await srv.call('GET', '/api/userdata/client');
  assert.deepEqual(Object.keys(r.state), ['algocoach-progress']);
});

test('backup → wipe → restore brings everything back, with a safety copy first', async () => {
  const b = await srv.call('GET', '/api/userdata/backup');
  assert.equal(b.backup.format, 'byterush-backup');
  assert.doesNotMatch(JSON.stringify(b.backup), /SECRET-KEY/);
  assert.ok(b.backup.projects.some((p) => p.name === 'Demo'));
  // wipe the notebook, then restore
  for (const n of (await srv.call('GET', '/api/notebook')).items) await srv.call('DELETE', `/api/notebook/${n.id}`);
  assert.equal((await srv.call('GET', '/api/notebook')).items.length, 0);
  const r = await srv.call('POST', '/api/userdata/restore', { backup: b.backup });
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.match(r.safetyCopy, /^before-restore-/);
  assert.equal((await srv.call('GET', '/api/notebook')).items.length, 20);
  // the project existed, so the restored copy is added next to it, never overwriting
  const projects = await srv.call('GET', '/api/projects', undefined, { 'x-language': 'python' });
  assert.deepEqual(projects.items.map((p) => p.name).sort(), ['Demo', 'Demo (restored 1)']);
  assert.ok((await readdir(path.join(srv.data, 'backups'))).some((f) => f.startsWith('before-restore-')));
});

test('restore refuses files that are not ByteRush backups', async () => {
  for (const backup of [null, { format: 'x' }, { format: 'byterush-backup', version: 1, docs: [{ kind: 'evil', lang: 'java', data: {} }] }, { format: 'byterush-backup', version: 9, docs: [] }]) {
    const r = await srv.call('POST', '/api/userdata/restore', { backup });
    assert.equal(r.status, 'error');
  }
});

test('the local server only answers on localhost (DNS rebinding)', async () => {
  // fetch() can't change the Host header, so use a raw request
  const status = (host) => new Promise((resolve, reject) => {
    const u = new URL(`${srv.base}/api/notebook`);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(await status('attacker.example.com'), 421);
  assert.equal(await status(`localhost:${new URL(srv.base).port}`), 200);
});
