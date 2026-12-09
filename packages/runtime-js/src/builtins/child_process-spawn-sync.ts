/**
 * `spawnSync` / `execFileSync`: a command this machine lacks is decided
 * synchronously (the executor's lookup), so Node's result — `error` ENOENT,
 * `status`/`signal`/`output` null, `pid` 0 — or Node's throw is exact. A
 * command that exists needs a synchronous child (ADR-0595 §sync).
 */

import { NotImplementedError } from '@riftydev/io';
import { buildChildExecutionPlan } from '../internal/node-entry-path.ts';
import { commandStartError, lookupChildCommand } from './child_process-commands.ts';
import { activeChildProcessContext, snapshotChildEnvironment } from './child_process-worker.ts';
import { NODE_PROCESS_IDENTITY } from './process-identity.ts';

interface SpawnSyncOptions {
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly shell?: boolean | string;
}

export interface SpawnSyncResult {
  readonly pid: number;
  readonly output: null;
  readonly stdout?: undefined;
  readonly stderr?: undefined;
  readonly status: null;
  readonly signal: null;
  readonly error: Error;
}

function normalize(
  file: string,
  argsOrOptions: unknown,
  options: unknown,
): { file: string; args: string[]; options: SpawnSyncOptions } {
  let args: string[] = [];
  let opts: SpawnSyncOptions = {};
  if (Array.isArray(argsOrOptions)) {
    args = argsOrOptions.map(String);
    if (typeof options === 'object' && options !== null) opts = options as SpawnSyncOptions;
  } else if (typeof argsOrOptions === 'object' && argsOrOptions !== null) {
    opts = argsOrOptions as SpawnSyncOptions;
  }
  if (opts.shell !== undefined && opts.shell !== null && opts.shell !== false) {
    const shell = typeof opts.shell === 'string' ? opts.shell : '/bin/sh';
    return { file: shell, args: ['-c', [file, ...args].join(' ')], options: opts };
  }
  return { file, args, options: opts };
}

function runSync(file: string, args: string[], opts: SpawnSyncOptions, member: string) {
  if (file !== 'node' && file !== NODE_PROCESS_IDENTITY.execPath) {
    const parent = activeChildProcessContext();
    const cwd = buildChildExecutionPlan(parent.cwd, opts.cwd).cwd;
    const env = snapshotChildEnvironment(opts.env, parent.env);
    const found = lookupChildCommand(file, args, { cwd, env });
    if (found.kind === 'error') {
      // Node's key order: `{ error, status, signal, output, pid, stdout, stderr }`.
      return {
        error: commandStartError('spawnSync', file, args, found.code),
        status: null,
        signal: null,
        output: null,
        pid: 0,
        stdout: undefined,
        stderr: undefined,
      } satisfies SpawnSyncResult;
    }
  }
  throw new NotImplementedError(
    `child_process.${member}`,
    'a synchronous child of a command that exists is not wired; use async spawn/execFile',
  );
}

export function spawnSync(
  file: string,
  argsOrOptions?: unknown,
  options?: unknown,
): SpawnSyncResult {
  const call = normalize(file, argsOrOptions, options);
  return runSync(call.file, call.args, call.options, 'spawnSync');
}

export function execFileSync(file: string, argsOrOptions?: unknown, options?: unknown): never {
  const call = normalize(file, argsOrOptions, options);
  const result = runSync(call.file, call.args, call.options, 'execFileSync');
  // Node: the start error carries the whole result (`checkExecSyncError`).
  throw Object.assign(result.error, result);
}
