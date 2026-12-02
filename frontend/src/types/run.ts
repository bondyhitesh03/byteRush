export interface CompileError { line: number; message: string; column?: number; file?: string } // file: set for projects with several files
export interface RunResult {
  status: 'ok' | 'compile_error' | 'runtime_error' | 'timeout' | 'unavailable' | 'error' | 'cancelled';
  stdout?: string; stderr?: string; timeMs?: number; truncated?: boolean; exitCode?: number;
  errors?: CompileError[]; message?: string; phase?: 'compile' | 'run';
}
export interface ProjectFile { path: string; content: string }
// Extra options for a run: Stop (signal + runId) and a project with several files instead of one source.
export interface RunOptions { signal?: AbortSignal; runId?: string; files?: ProjectFile[]; entry?: string }
export type Language = 'java' | 'c' | 'cpp' | 'python' | 'js'; // languages the server can run (JavaScript runs in the browser)
