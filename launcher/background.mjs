#!/usr/bin/env node
// ByteRush silent launcher: used by ByteRush.app. No Terminal window, no prompts.
// Starts the server in the background (or restarts it if ByteRush was updated) and opens the browser.
// After an update it rebuilds quietly and shows a small macOS notification while it does.
// Exit codes: 0 = opened, 2 = first-time setup needed (the app then opens the visible setup window once).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, findRunning, findFreePort, waitForServer, javaState, openBrowser, hashFiles, startDetached, stopIfOutdated } from './launch.mjs';

const IS_MAC = process.platform === 'darwin';
const osa = (script) => { if (IS_MAC) spawnSync('osascript', ['-e', script], { stdio: 'ignore' }); };
const notify = (text) => osa(`display notification ${JSON.stringify(text)} with title "ByteRush"`);
// A message box instead of a Terminal window. Returns true if the person asks to see the setup window.
const problem = (text) => {
  if (!IS_MAC) return true;
  const r = spawnSync('osascript', ['-e', `display dialog ${JSON.stringify(text)} with title "ByteRush" buttons {"Open setup window", "OK"} default button "OK" with icon caution`], { encoding: 'utf8' });
  return (r.stdout || '').includes('Open setup window');
};

const dataDir = process.env.BYTERUSH_DATA || path.join(os.homedir(), 'ByteRush-Data');
fs.mkdirSync(dataDir, { recursive: true });
const logFile = path.join(dataDir, 'byterush.log');

const running = await findRunning();
if (running && !(await stopIfOutdated(dataDir, running))) { openBrowser(`http://localhost:${running}`); process.exit(0); }

// The first run needs the visible setup window (it installs things and may ask questions). After that, never.
const frontend = path.join(ROOT, 'frontend');
const stampFile = path.join(frontend, 'dist', '.stamp');
const STAMP_FILES = ['frontend/package.json', 'frontend/index.html', 'frontend/vite.config.ts', 'frontend/tsconfig.json', 'frontend/src', 'frontend/public'];
const built = fs.existsSync(path.join(frontend, 'dist', 'index.html')) && fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === hashFiles(ROOT, STAMP_FILES);
const depsOk = fs.existsSync(path.join(ROOT, 'backend', 'node_modules', 'express'));
if (!depsOk || !fs.existsSync(path.join(frontend, 'node_modules', 'vite'))) process.exit(2);
if (!built) { // ByteRush was updated: rebuild the website quietly
  notify('Updating ByteRush… it opens in about a minute.');
  const r = spawnSync('npm', ['run', 'build'], { cwd: frontend, encoding: 'utf8', env: process.env, maxBuffer: 20 * 1024 * 1024 });
  if (r.status !== 0) {
    fs.appendFileSync(logFile, `\n--- website build failed ${new Date().toISOString()} ---\n${r.stdout || ''}\n${r.stderr || ''}\n`);
    process.exit(problem(`ByteRush couldn't finish updating. The details are in ${logFile}.`) ? 2 : 0);
  }
  fs.writeFileSync(stampFile, hashFiles(ROOT, STAMP_FILES));
}

const port = Number(process.env.BYTERUSH_PORT) || await findFreePort();
if (!port) { problem('No free port between 3001 and 3020. Close other programs and open ByteRush again.'); process.exit(0); }
const java = javaState();
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', RUNNER: process.env.RUNNER || 'local', BYTERUSH_DATA: dataDir, BYTERUSH_DESKTOP: '1' };
if (java.home) { env.JAVA_HOME = java.home; env.PATH = `${path.join(java.home, 'bin')}${path.delimiter}${env.PATH || ''}`; }

startDetached({ entry: path.join(ROOT, 'backend', 'server.js'), env, dataDir });
if (!(await waitForServer(port))) process.exit(problem(`ByteRush didn't start. The details are in ${logFile}.`) ? 2 : 0);
openBrowser(`http://localhost:${port}`);
process.exit(0);
