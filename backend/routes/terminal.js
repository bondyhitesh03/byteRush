// A restricted terminal for projects (desktop / local mode only). Each command runs once (not an interactive shell) in the
// project folder with:
//   - macOS: the same sandbox as Run, plus write access to this project's folder only; no network
//   - Linux: no network when the system allows it (unshare); CPU, file-size and process limits
//   - a 30-second time limit and 64 KB of output
// Windows: not available (there is no sandbox to put it in).
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { Router } from '../middleware/safeRouter.js';
import { isPublicMode } from '../services/publicMode.js';
import { projectDir } from '../services/projects.js';
import { sandboxProfile, SAFE_ENV, DROP, IS_WIN, processLimit, localInfo } from '../services/java-execution/local.js';

const router = Router();
const MAX_OUT = 64 * 1024;
router.use((_req, res, next) => (isPublicMode() ? res.status(403).json({ status: 'error', message: 'The terminal is available in the desktop app.' }) : next()));
const bad = (res, message, http = 400) => res.status(http).json({ status: 'error', message });
const quote = (s) => s.replace(/(["\\])/g, '\\$1');

export async function terminalSupport() {
  if (IS_WIN) return { available: false, sandbox: 'none', message: 'The terminal is not available on Windows yet (ByteRush has no sandbox for it there).' };
  if (process.platform === 'darwin') return (await sandboxProfile()) ? { available: true, sandbox: 'macos', message: 'Sandboxed: no network; it can only change files in this project (and temporary files).' } : { available: false, sandbox: 'none', message: 'The macOS sandbox could not be started on this computer, so the terminal is off.' };
  return { available: true, sandbox: localInfo().networkBlocked ? 'linux-nonet' : 'limits', message: localInfo().networkBlocked ? 'No network; CPU, file-size and process limits.' : 'CPU, file-size and process limits (network could not be blocked on this system).' };
}

router.get('/support', async (_req, res) => res.json({ status: 'ok', ...(await terminalSupport()) }));

router.post('/:name/run', async (req, res) => {
  const sup = await terminalSupport();
  if (!sup.available) return bad(res, sup.message, 403);
  let dir;
  try { dir = projectDir(req.language, req.params.name); } catch (e) { return bad(res, e.message); }
  if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) return bad(res, 'That project no longer exists.', 404);
  const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
  if (!command) return bad(res, 'Type a command.');
  if (command.length > 2000) return bad(res, 'That command is too long.', 413);
  const real = await fs.realpath(dir);
  const limits = `ulimit -t 20 2>/dev/null; ulimit -f 16384 2>/dev/null; ulimit -u ${processLimit()} 2>/dev/null; cd "${quote(real)}" && ${command}`;
  const base = ['bash', '-c', limits];
  let argv = base;
  if (sup.sandbox === 'macos') argv = ['sandbox-exec', '-p', `${await sandboxProfile()}(allow file-write* (subpath "${quote(real)}"))`, ...base];
  else if (sup.sandbox === 'linux-nonet') argv = ['unshare', '-rn', ...base];
  const started = Date.now();
  const p = spawn(argv[0], argv.slice(1), { cwd: real, env: { ...SAFE_ENV, TERM: 'dumb', HOME: SAFE_ENV.HOME }, detached: true, stdio: ['ignore', 'pipe', 'pipe'], ...DROP });
  let out = ''; let truncated = false; let timedOut = false;
  const add = (d) => { if (out.length >= MAX_OUT) { truncated = true; return; } out += d.toString('utf8'); };
  p.stdout.on('data', add); p.stderr.on('data', add);
  const kill = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } };
  const timer = setTimeout(() => { timedOut = true; kill(); }, 30_000);
  res.on('close', () => { if (!res.writableFinished) kill(); });
  p.on('error', (e) => { clearTimeout(timer); if (!res.headersSent) bad(res, `Could not start the command: ${e.message}`, 500); });
  p.on('close', (code) => {
    clearTimeout(timer);
    if (res.headersSent) return;
    res.json({ status: 'ok', output: out.split(real + '/').join(''), exitCode: code, timedOut, truncated, ms: Date.now() - started });
  });
});

export default router;
