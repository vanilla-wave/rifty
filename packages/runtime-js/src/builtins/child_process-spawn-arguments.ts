/**
 * The front of Node's `normalizeSpawnArguments` (`spawn`, `spawnSync`): the
 * call form, `shell` as a truthiness test, DEP0190, and the child's env as
 * `${key}=${value}` pairs.
 */

import { loadBuiltin } from '@riftydev/io';
import { invalidArgType } from '../internal/node-received.ts';

interface ShellOption {
  readonly shell?: unknown;
}

let shellArgsWarned = false;

/**
 * `spawn(file, args?, options?)` or `spawn(file, options)`; a truthy `shell`
 * turns the call into `<shell> -c '<file args…>'`.
 */
export function normalizeSpawnCall<O extends ShellOption>(
  file: string,
  argsOrOptions: unknown,
  maybeOptions: O | undefined,
): { readonly file: string; readonly args: string[]; readonly options: O } {
  let args: string[];
  let options: unknown = maybeOptions;
  if (Array.isArray(argsOrOptions)) {
    args = argsOrOptions.slice();
  } else if (argsOrOptions === null || argsOrOptions === undefined) {
    args = [];
  } else if (typeof argsOrOptions !== 'object') {
    throw invalidArgType('"args" argument', 'of type object', argsOrOptions);
  } else {
    options = argsOrOptions;
    args = [];
  }
  if (options === undefined) options = {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw invalidArgType('"options" argument', 'of type object', options);
  }
  const opts = options as O;
  const shell = opts.shell;
  if (
    shell !== undefined &&
    shell !== null &&
    typeof shell !== 'boolean' &&
    typeof shell !== 'string'
  ) {
    throw invalidArgType('"options.shell" property', 'one of type boolean or string', shell);
  }
  if (!shell) return { file, args, options: opts };
  if (args.length > 0 && !shellArgsWarned) {
    shellArgsWarned = true;
    const process = loadBuiltin('process') as unknown as {
      emitWarning(message: string, type: string, code: string): void;
    };
    process.emitWarning(
      'Passing args to a child process with shell option true can lead to security vulnerabilities, as the arguments are not escaped, only concatenated.',
      'DeprecationWarning',
      'DEP0190',
    );
  }
  return {
    file: typeof shell === 'string' ? shell : '/bin/sh',
    args: ['-c', [file, ...args].join(' ')],
    options: { ...opts, shell: false },
  };
}
