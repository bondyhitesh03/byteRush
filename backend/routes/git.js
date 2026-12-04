// Git for projects (desktop / local mode only). Runs your computer's own `git` inside the project folder, with an argument
// list (never a shell), no interactive prompts, and time limits. Push and pull use the SSH keys or credential helper you
// already set up for git; ByteRush never asks for or stores a password or token.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from '../middleware/safeRouter.js';
import { isPublicMode } from '../services/publicMode.js';
import { projectDir } from '../services/projects.js';
import { safeRelPath } from '../services/java-execution/workspace.js';

const router = Router();
router.use((_req, res, next) => (isPublicMode() ? res.status(403).json({ status: 'error', message: 'Git is available in the desktop app.' }) : next()));
const bad = (res, message, http = 400) => res.status(http).json({ status: 'error', message });

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo', SSH_ASKPASS: 'echo', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=15', LANG: 'C', LC_ALL: 'C' };
delete ENV.ELECTRON_RUN_AS_NODE;
function git(cwd, args, { timeout = 20_000, input } = {}) {
  return new Promise((resolve) => {
    const p = execFile('git', ['-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args], { cwd, env: ENV, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') return resolve({ missing: true, code: -1, stdout: '', stderr: '' });
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), timedOut: Boolean(err?.killed) });
    });
    p.stdin?.end(input ?? ''); // git must never wait for typed input
  });
}
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[\w.\-/]{1,100}(?<![./])$/;
const REMOTE = /^(https:\/\/[\w.\-]+(:\d+)?\/[\w.\-~/%]+|git@[\w.\-]+:[\w.\-~/]+|ssh:\/\/[\w.\-@]+(:\d+)?\/[\w.\-~/]+)$/;
const errText = (r) => (r.stderr || r.stdout).trim().split('\n').filter((l) => !/^hint:/.test(l)).slice(-6).join('\n');

// Resolves the project folder for :name (and checks it exists).
async function dirOf(req, res) {
  let dir;
  try { dir = projectDir(req.language, req.params.name); } catch (e) { bad(res, e.message); return null; }
  if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) { bad(res, 'That project no longer exists.', 404); return null; }
  return dir;
}
const isRepo = async (dir) => Boolean(await fs.stat(path.join(dir, '.git')).catch(() => null));

router.get('/:name/status', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const v = await git(dir, ['--version']);
  if (v.missing) return res.json({ status: 'ok', available: false, message: process.platform === 'darwin' ? 'Git is not installed. Open Terminal and run: xcode-select --install' : 'Git is not installed. Get it from https://git-scm.com/downloads' });
  if (!(await isRepo(dir))) return res.json({ status: 'ok', available: true, repo: false });
  const [st, br, log, rem, who] = await Promise.all([
    git(dir, ['status', '--porcelain=v1', '--branch', '-uall']),
    git(dir, ['branch', '--format=%(refname:short)']),
    git(dir, ['log', '-15', '--pretty=format:%h%x09%an%x09%ar%x09%s']),
    git(dir, ['remote', '-v']),
    git(dir, ['config', 'user.name']),
  ]);
  const lines = st.stdout.split('\n').filter(Boolean);
  const head = lines[0]?.startsWith('## ') ? lines.shift().slice(3) : '';
  const branch = head.replace(/^No commits yet on /, '').split('...')[0].trim();
  const ahead = Number((/ahead (\d+)/.exec(head) || [])[1] || 0); const behind = Number((/behind (\d+)/.exec(head) || [])[1] || 0);
  const files = lines.map((l) => ({ index: l[0], worktree: l[1], path: l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop() })).filter((f) => f.path !== '.byterush.json');
  res.json({ status: 'ok', available: true, repo: true, branch, ahead, behind, upstream: head.includes('...'), files,
    branches: br.stdout.split('\n').filter(Boolean),
    log: log.code === 0 ? log.stdout.split('\n').filter(Boolean).map((l) => { const [hash, author, when, ...msg] = l.split('\t'); return { hash, author, when, message: msg.join('\t') }; }) : [],
    remote: (/^origin\s+(\S+)\s+\(push\)/m.exec(rem.stdout) || [])[1] || '', hasIdentity: Boolean(who.stdout.trim()) });
});

router.post('/:name/init', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  if (await isRepo(dir)) return res.json({ status: 'ok' });
  let r = await git(dir, ['init', '-b', 'main']);
  if (r.code !== 0) r = await git(dir, ['init']); // older git has no -b
  if (r.code !== 0) return bad(res, errText(r) || 'git init failed.');
  const ignore = path.join(dir, '.gitignore');
  if (!(await fs.stat(ignore).catch(() => null))) await fs.writeFile(ignore, '.byterush.json\n*.class\nmain\nmain.exe\na.out\n__pycache__/\nnode_modules/\n');
  res.json({ status: 'ok' });
});

router.get('/:name/diff', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const p = typeof req.query.path === 'string' && req.query.path ? safeRelPath(req.query.path) : null;
  if (req.query.path && !p) return bad(res, 'Bad path.');
  const args = ['diff', ...(req.query.staged === '1' ? ['--cached'] : []), '--no-ext-diff', '--', ...(p ? [p] : ['.'])];
  let r = await git(dir, args);
  if (!r.stdout && p && req.query.staged !== '1') { // a new, untracked file: show it as added
    const st = await git(dir, ['status', '--porcelain', '--', p]);
    if (st.stdout.startsWith('??')) r = await git(dir, ['diff', '--no-index', '--no-ext-diff', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', p]);
  }
  res.json({ status: 'ok', diff: r.stdout.slice(0, 300_000) });
});

const paths = (body) => (Array.isArray(body?.paths) ? body.paths.map((x) => safeRelPath(x)).filter(Boolean).slice(0, 500) : []);
router.post('/:name/stage', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const ps = paths(req.body); const r = await git(dir, ['add', '--', ...(ps.length ? ps : ['.'])]);
  r.code === 0 ? res.json({ status: 'ok' }) : bad(res, errText(r));
});
router.post('/:name/unstage', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const ps = paths(req.body);
  let r = await git(dir, ['restore', '--staged', '--', ...(ps.length ? ps : ['.'])]);
  if (r.code !== 0) r = await git(dir, ['rm', '--cached', '-r', '-q', '--', ...(ps.length ? ps : ['.'])]); // before the first commit
  r.code === 0 ? res.json({ status: 'ok' }) : bad(res, errText(r));
});
router.post('/:name/discard', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const ps = paths(req.body); if (!ps.length) return bad(res, 'Pick the files to discard.');
  const r = await git(dir, ['checkout', '--', ...ps]);
  r.code === 0 ? res.json({ status: 'ok' }) : bad(res, errText(r));
});

router.post('/:name/commit', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const msg = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2000) : '';
  if (!msg) return bad(res, 'Write a commit message first.');
  const name = typeof req.body?.authorName === 'string' ? req.body.authorName.trim().slice(0, 100) : '';
  const email = typeof req.body?.authorEmail === 'string' ? req.body.authorEmail.trim().slice(0, 200) : '';
  if (name || email) { // saved for this project only (git config, inside the project's .git folder)
    if (!name || !/^[^\s@<>]+@[^\s@<>]+$/.test(email) || /[<>\n]/.test(name)) return bad(res, 'Enter a name and a valid email for your commits.');
    await git(dir, ['config', 'user.name', name]); await git(dir, ['config', 'user.email', email]);
  }
  if (req.body?.all === true) await git(dir, ['add', '-A']);
  // useConfigOnly: never commit under a guessed name like you@your-mac.local; ask once instead.
  const r = await git(dir, ['-c', 'user.useConfigOnly=true', 'commit', '-F', '-'], { input: msg });
  if (r.code === 0) return res.json({ status: 'ok', output: r.stdout.split('\n')[0] });
  if (/Please tell me who you are|empty ident|user\.email|no email was given|auto-detection is disabled/i.test(r.stderr)) return res.status(409).json({ status: 'error', code: 'identity', message: 'Git needs your name and email for commits (saved for this project).' });
  if (/nothing to commit|no changes added/i.test(r.stdout + r.stderr)) return bad(res, 'Nothing to commit: stage some changes first.');
  bad(res, errText(r));
});

router.post('/:name/branch', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const b = String(req.body?.name ?? '');
  if (!BRANCH.test(b)) return bad(res, 'Use letters, digits, - _ . / for branch names.');
  const r = req.body?.create === true ? await git(dir, ['switch', '-c', b]) : await git(dir, ['switch', b]);
  r.code === 0 ? res.json({ status: 'ok' }) : bad(res, errText(r) || 'Could not switch branch (commit or discard your changes first).');
});

router.post('/:name/remote', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const url = String(req.body?.url ?? '').trim();
  if (!REMOTE.test(url)) return bad(res, 'Paste the repository address from GitHub, e.g. https://github.com/you/project.git or git@github.com:you/project.git');
  const has = (await git(dir, ['remote'])).stdout.split('\n').includes('origin');
  const r = await git(dir, has ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
  r.code === 0 ? res.json({ status: 'ok' }) : bad(res, errText(r));
});

const AUTH_HINT = 'Git could not sign in. Push and pull use your own git setup: an SSH key added to GitHub, or GitHub CLI (gh auth login) / a credential helper for https. ByteRush never asks for your password.';
router.post('/:name/push', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  if (!BRANCH.test(branch)) return bad(res, 'Make a first commit before pushing.');
  const r = await git(dir, ['push', '-u', 'origin', branch], { timeout: 90_000 });
  if (r.code === 0) return res.json({ status: 'ok', output: errText(r) });
  bad(res, r.timedOut ? 'Push took too long (check your internet connection).' : /Authentication|Permission denied|could not read Username|terminal prompts disabled/i.test(r.stderr) ? AUTH_HINT : errText(r));
});
router.post('/:name/pull', async (req, res) => {
  const dir = await dirOf(req, res); if (!dir) return;
  const r = await git(dir, ['pull', '--ff-only'], { timeout: 90_000 });
  if (r.code === 0) return res.json({ status: 'ok', output: errText(r) });
  bad(res, r.timedOut ? 'Pull took too long (check your internet connection).' : /Authentication|Permission denied|could not read Username|terminal prompts disabled/i.test(r.stderr) ? AUTH_HINT : /Not possible to fast-forward|diverged/i.test(r.stderr) ? 'Your branch and the remote have both changed. Merge them in a terminal with git pull (ByteRush only does fast-forward pulls).' : errText(r));
});

export default router;
