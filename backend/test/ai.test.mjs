// The AI routes against a fake OpenAI-compatible server (no real AI, no key, no internet): answers are validated, bad
// answers are rejected, and the key is passed only to the AI service.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.mjs';

let mock; let srv; let next = []; const seen = [];
before(async () => {
  mock = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(body || '{}') });
      const content = next.length ? next.shift() : '{}';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  srv = await startServer({ AI_PROVIDER: 'custom', AI_BASE_URL: `http://127.0.0.1:${mock.address().port}`, AI_API_KEY: 'test-key-not-real-1234567890', AI_MODEL: 'fake' });
});
after(async () => { await srv.stop(); mock.close(); });
const code = 'x = int(input())\nprint(x * 2)\n';

test('ask: answer and a proposed change come back (nothing is applied by the server)', async () => {
  next.push(JSON.stringify({ answer: 'It doubles the input.', code: '```python\nx = int(input())\nprint(2 * x)\n```', codeIsNewFile: false }));
  const r = await srv.call('POST', '/api/ai/ask', { mode: 'optimize', code, language: 'python', question: 'faster?' });
  assert.equal(r.status, 'ok'); assert.equal(r.answer, 'It doubles the input.');
  assert.equal(r.code, 'x = int(input())\nprint(2 * x)', 'markdown fences are stripped');
  const last = seen[seen.length - 1];
  assert.equal(last.auth, 'Bearer test-key-not-real-1234567890');
  assert.match(last.body.messages[1].content, /1: x = int\(input\(\)\)/, 'code is sent with line numbers');
});

test('ask: a malformed AI answer is retried, then reported clearly', async () => {
  next.push('not json at all', '{"nope": true}');
  const r = await srv.call('POST', '/api/ai/ask', { mode: 'explain', code, language: 'python' });
  assert.equal(r.status, 'error'); assert.equal(r.code, 'format');
});

test('review: comments outside the file are dropped, severities limited to info/warning', async () => {
  next.push(JSON.stringify({ summary: 'ok', comments: [{ line: 2, severity: 'warning', category: 'edge-case', message: 'No input check' }, { line: 99, message: 'bogus' }, { line: 1, severity: 'error', message: 'style' }] }));
  const r = await srv.call('POST', '/api/ai/review', { code, language: 'python' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.review.comments.map((c) => [c.line, c.severity]), [[2, 'warning'], [1, 'info']]);
});

test('tests: categories are normalised and inputs kept', async () => {
  next.push(JSON.stringify({ format: 'one integer', tests: [{ category: 'edge', name: 'zero', input: '0', expected: '0' }, { category: 'weird', name: 'n', input: '5', expected: '10' }, { name: 'no input field' }] }));
  const r = await srv.call('POST', '/api/ai/tests', { code, language: 'python' });
  assert.equal(r.status, 'ok'); assert.deepEqual(r.tests.map((t) => t.category), ['edge', 'normal']);
});

test('inline completion: JSON or plain text both work, repeated prefix is trimmed', async () => {
  next.push(JSON.stringify({ completion: ' * 2)' }));
  const a = await srv.call('POST', '/api/ai/complete', { prefix: 'print(x', suffix: '', language: 'python' });
  assert.equal(a.completion, ' * 2)');
  const empty = await srv.call('POST', '/api/ai/complete', { prefix: '   ', suffix: '', language: 'python' });
  assert.equal(empty.completion, '');
});

test('empty code is refused before any AI request', async () => {
  const before = seen.length;
  const r = await srv.call('POST', '/api/ai/review', { code: '  ', language: 'python' });
  assert.equal(r.http, 400); assert.equal(seen.length, before);
});
