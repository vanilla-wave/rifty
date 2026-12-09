/** `execFile` argument normalization and validation, in Node's order and error shapes. */

import { NotImplementedError } from '@riftydev/io';
import type { NodeIpcSerialization } from '../internal/node-ipc-serialization.ts';
import type { BufferedExecutionCallback } from './child_process-output.ts';
import type { SpawnStdio } from './child_process-worker.ts';

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  stdio?: SpawnStdio;
  silent?: boolean;
  serialization?: NodeIpcSerialization;
  execArgv?: unknown;
  /** `true` runs the command line through `/bin/sh -c`; a string names the shell. */
  shell?: boolean | string;
  timeout?: number;
  killSignal?: number | string;
  signal?: AbortSignal;
  /** Internal flag set by `fork()` to enable IPC. */
  __fork?: boolean;
  /** Internal: fork's compiled startup tokens (ADR-0449). */
  __execArgv?: readonly string[];
  /** Internal: a host program's child, already found by it (on `PATH`, as a builtin, by path). */
  __found?: boolean;
}

export interface ExecOptions extends SpawnOptions {
  encoding?: string | null;
  maxBuffer?: number;
}

export interface ExecFileOptions extends ExecOptions {
  argv0?: string;
  gid?: number;
  uid?: number;
  windowsHide?: boolean;
  windowsVerbatimArguments?: boolean;
}

export function normalizeExecFileArguments(
  argsOrOptions: string[] | ExecFileOptions | BufferedExecutionCallback | null | undefined,
  optionsOrCallback: ExecFileOptions | BufferedExecutionCallback | null | undefined,
  callback: BufferedExecutionCallback | null | undefined,
): {
  readonly args: string[];
  readonly options: ExecFileOptions;
  readonly callback: BufferedExecutionCallback | null | undefined;
} {
  let args: string[] = [];
  let options: ExecFileOptions = {};
  let resolvedCallback = callback;

  if (Array.isArray(argsOrOptions)) {
    args = [...argsOrOptions];
    if (typeof optionsOrCallback === 'function') resolvedCallback = optionsOrCallback;
    else if (optionsOrCallback !== null && optionsOrCallback !== undefined) {
      validateExecFileOptions(optionsOrCallback);
      options = optionsOrCallback;
    }
  } else if (typeof argsOrOptions === 'function') {
    resolvedCallback = argsOrOptions;
  } else if (argsOrOptions !== null && argsOrOptions !== undefined) {
    if (typeof argsOrOptions !== 'object') {
      throw nodeExecFileTypeError('args', 'object', argsOrOptions);
    }
    validateExecFileOptions(argsOrOptions);
    options = argsOrOptions;
    resolvedCallback =
      typeof optionsOrCallback === 'function'
        ? optionsOrCallback
        : (optionsOrCallback as BufferedExecutionCallback | null | undefined);
  } else if (typeof optionsOrCallback === 'function') {
    resolvedCallback = optionsOrCallback;
  } else if (optionsOrCallback !== null && optionsOrCallback !== undefined) {
    validateExecFileOptions(optionsOrCallback);
    options = optionsOrCallback;
  }

  if (resolvedCallback !== null && resolvedCallback !== undefined) {
    if (typeof resolvedCallback !== 'function') {
      throw nodeExecFileTypeError('callback', 'function', resolvedCallback);
    }
  }
  return { args, options, callback: resolvedCallback };
}

export function validateExecFileOptions(value: unknown): asserts value is ExecFileOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw nodeExecFileTypeError('options', 'object', value);
  }
}

export function validateExecFileString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') throw nodeExecFileTypeError(name, 'string', value);
  if (value.includes('\0')) {
    throw Object.assign(
      new TypeError(`The argument '${name}' must be a string without null bytes`),
      {
        code: 'ERR_INVALID_ARG_VALUE',
      },
    );
  }
}

export function validateExecFilePlatformOptions(options: ExecFileOptions): void {
  if (options.cwd !== undefined && options.cwd !== null && typeof options.cwd !== 'string') {
    throw nodeExecFileTypeError('options.cwd', 'string', options.cwd);
  }
  if (options.env !== undefined && options.env !== null && typeof options.env !== 'object') {
    throw nodeExecFileTypeError('options.env', 'object', options.env);
  }
  for (const [name, value] of [
    ['argv0', options.argv0],
    ['gid', options.gid],
    ['uid', options.uid],
  ] as const) {
    if (value != null) throw new NotImplementedError(`child_process.execFile.${name}`);
  }
  if (options.signal === null) {
    throw nodeExecFileTypeError('options.signal', 'AbortSignal', options.signal);
  }
}

export function nodeExecFileTypeError(name: string, expected: string, value: unknown): TypeError {
  return Object.assign(
    new TypeError(
      `The "${name}" argument must be of type ${expected}. Received type ${typeof value}`,
    ),
    { code: 'ERR_INVALID_ARG_TYPE' },
  );
}
