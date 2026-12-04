// Git and the restricted terminal on a project.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers.mjs';

const hasGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const H = { 'x-language': 'python' };
let srv;
before(async () => {
  srv = await startServer({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }); // no identity from your own git config
  await srv.call('POST', '/api/projects', { name: 'Repo', main: 'main.py', files: [{ path: 'main.py', content: 'print("hi")\n' }] }, H);
});
after(async () => { await srv.stop(); });

test('git: init, status, commit (asks for an identity once), branch', { skip: !hasGit && 'git missing' }, async () => {
  assert.equal((await srv.call('GET', '/api/git/Repo/status', undefined, H)).repo, false);
  assert.equal((await srv.call('POST', '/api/git/Repo/init', {}, H)).status, 'ok');
  const st = await srv.call('GET', '/api/git/Repo/status', undefined, H);
  assert.equal(st.repo, true);
  assert.ok(st.files.some((f) => f.path === 'main.py' && f.worktree === '?'));
  assert.ok(!st.files.some((f) => f.path === '.byterush.json'), 'ByteRush metadata is hidden');
  const d = await srv.call('GET', '/api/git/Repo/diff?path=main.py', undefined, H);
  assert.match(d.diff, /\+print\("hi"\)/);
  const c1 = await srv.call('POST', '/api/git/Repo/commit', { message: 'first', all: true }, H);
  assert.equal(c1.code, 'identity');
  const c2 = await srv.call('POST', '/api/git/Repo/commit', { message: 'first', all: true, authorName: 'Test', authorEmail: 'test@example.com' }, H);
  assert.equal(c2.status, 'ok', c2.message);
  const st2 = await srv.call('GET', '/api/git/Repo/status', undefined, H);
  assert.equal(st2.files.length, 0); assert.equal(st2.log[0].message, 'first');
  assert.equal((await srv.call('POST', '/api/git/Repo/branch', { name: 'feature/x', create: true }, H)).status, 'ok');
  assert.equal((await srv.call('GET', '/api/git/Repo/status', undefined, H)).branch, 'feature/x');
  for (const name of ['-evil', 'a..b', 'x y']) assert.equal((await srv.call('POST', '/api/git/Repo/branch', { name, create: true }, H)).status, 'error', name);
  assert.equal((await srv.call('POST', '/api/git/Repo/remote', { url: '--upload-pack=evil' }, H)).status, 'error');
  assert.equal((await srv.call('POST', '/api/git/Repo/remote', { url: 'https://github.com/example/repo.git' }, H)).status, 'ok');
  const st3 = await srv.call('GET', '/api/git/Repo/status', undefined, H);
  assert.equal(st3.remote, 'https://github.com/example/repo.git');
  assert.equal(st3.upstream, false); // connected but never uploaded: the panel says "not uploaded" instead of "up to date"
});

test('terminal: runs in the project folder and can change its files', async (t) => {
  const sup = await srv.call('GET', '/api/terminal/support');
  if (!sup.available) { t.skip(sup.message); return; }
  const r = await srv.call('POST', '/api/terminal/Repo/run', { command: 'echo made > note.txt && ls' }, H);
  assert.equal(r.status, 'ok'); assert.match(r.output, /note\.txt/); assert.equal(r.exitCode, 0);
  const py = await srv.call('POST', '/api/terminal/Repo/run', { command: 'python3 main.py' }, H);
  assert.match(py.output, /hi/);
});

test('terminal (macOS sandbox): no writes outside the project, no network', { skip: process.platform !== 'darwin' && 'macOS only' }, async () => {
  const outside = path.join(process.env.HOME, `.byterush-sandbox-test-${process.pid}`); // not a temp folder (those are allowed)
  const r = await srv.call('POST', '/api/terminal/Repo/run', { command: `echo x > "${outside}"` }, H);
  const escaped = existsSync(outside);
  if (escaped) rmSync(outside, { force: true });
  assert.notEqual(r.exitCode, 0); assert.equal(escaped, false);
  const net = await srv.call('POST', '/api/terminal/Repo/run', { command: 'curl -sS -m 5 https://example.com >/dev/null && echo ONLINE || echo BLOCKED' }, H);
  assert.match(net.output, /BLOCKED/);
});

test('terminal: long commands are stopped', async (t) => {
  const sup = await srv.call('GET', '/api/terminal/support');
  if (!sup.available) { t.skip(sup.message); return; }
  const r = await srv.call('POST', '/api/terminal/Repo/run', { command: 'while true; do :; done' }, H);
  assert.ok(r.timedOut || r.exitCode !== 0);
});
