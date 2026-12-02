// Public mode (a shared server for strangers): features that touch the computer are refused, runs are capped at 10 s.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

const H = { 'x-client-id': '123e4567-e89b-12d3-a456-426614174000' };
let srv;
before(async () => { srv = await startServer({ PUBLIC_MODE: 'true' }); });
after(async () => { await srv.stop(); });

test('projects, debugger, terminal and git are refused', async () => {
  for (const p of ['/api/projects', '/api/debug/support', '/api/terminal/support', '/api/git/x/status']) {
    const r = await srv.call('GET', p, undefined, H);
    assert.equal(r.http, 403, p);
  }
});
test('running code still works, and the time limit is capped at 10 seconds', async () => {
  const ok = await srv.call('POST', '/api/run', { language: 'js', code: 'console.log(6 * 7)' }, H);
  assert.equal(ok.stdout.trim(), '42');
  const loop = await srv.call('POST', '/api/run', { language: 'js', code: 'while (true) {}', timeLimit: 30 }, H);
  assert.equal(loop.status, 'timeout'); assert.ok(loop.timeMs < 13_000, `took ${loop.timeMs} ms`);
});
test('requests without a browser id are refused', async () => {
  assert.equal((await srv.call('GET', '/api/notebook')).http, 400);
});
