/**
 * `spawnSync` / `execFileSync`: a command this machine lacks is decided
 * synchronously (the executor's lookup), so Node's result — `error` ENOENT,
 * `status`/`signal`/`output` null, `pid` 0 — or Node's throw is exact. A
 * command that exists needs a synchronous child (ADR-0595 §sync).
 */

import { NotImplementedError } from '@riftydev/io';
import { buildChildExecutionPlan } from '../internal/node-entry-path.ts';
import { commandStartError, lookupChildCommand } from './child_process-commands.ts';
import { normalizeSpawnCall } from './child_process-spawn-arguments.ts';
import {
  activeChildProcessContext,
  activeGuestCwd,
  snapshotChildEnvironment,
} from './child_process-worker.ts';
import { syncMirror } from './fs-sync-mirror.ts';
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

function startFailure(
  file: string,
  args: string[],
  code: 'ENOENT' | 'ENOTDIR' | 'EACCES',
): SpawnSyncResult {
  // Node's key order: `{ error, status, signal, output, pid, stdout, stderr }`.
  return {
    error: commandStartError('spawnSync', file, args, code),
    status: null,
    signal: null,
    output: null,
    pid: 0,
    stdout: undefined,
    stderr: undefined,
  };
}

function runSync(file: string, args: string[], opts: SpawnSyncOptions, member: string) {
  const parent = activeChildProcessContext();
  const cwd = buildChildExecutionPlan(activeGuestCwd(), opts.cwd).cwd;
  // A `cwd` it cannot enter: Node's ENOENT / ENOTDIR result for the command.
  if (opts.cwd !== undefined) {
    const stat = syncMirror().statSyncOrNull(cwd);
    if (stat === null) return startFailure(file, args, 'ENOENT');
    if (!stat.isDirectory) return startFailure(file, args, 'ENOTDIR');
  }
  if (file !== NODE_PROCESS_IDENTITY.execPath) {
    const env = snapshotChildEnvironment(opts.env, parent.env);
    const found = lookupChildCommand(file, args, { cwd, env });
    if (found.kind === 'error') return startFailure(file, args, found.code);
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
  const call = normalizeSpawnCall(file, argsOrOptions, options as SpawnSyncOptions | undefined);
  return runSync(call.file, call.args, call.options, 'spawnSync');
}

export function execFileSync(file: string, argsOrOptions?: unknown, options?: unknown): never {
  const call = normalizeSpawnCall(file, argsOrOptions, options as SpawnSyncOptions | undefined);
  const result = runSync(call.file, call.args, call.options, 'execFileSync');
  // Node: the start error carries the whole result (`checkExecSyncError`).
  throw Object.assign(result.error, result);
}
