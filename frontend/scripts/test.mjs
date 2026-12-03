// Runs the frontend unit tests (tests/*.test.ts): each is bundled with esbuild (already installed with Vite) and run with
// Node's built-in test runner. No extra dependencies.
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(path.join(tmpdir(), 'byterush-fe-tests-'));
const tests = readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.ts'));
try {
  await build({ entryPoints: tests.map((f) => path.join(ROOT, 'tests', f)), outdir: out, bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, logLevel: 'warning', inject: [path.join(ROOT, 'tests', 'setup.ts')] });
  const r = spawnSync(process.execPath, ['--test', ...readdirSync(out).map((f) => path.join(out, f))], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally { rmSync(out, { recursive: true, force: true }); }
