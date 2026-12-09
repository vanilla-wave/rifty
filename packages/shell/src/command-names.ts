/** The shell's own commands (builtins.ts), apart so a lookup reads the names without loading them. */
export const CORE_COMMAND_NAMES = [
  'pwd',
  'cd',
  'echo',
  'ls',
  'cat',
  'mkdir',
  'rm',
  'env',
  'find',
  'grep',
  'git',
  'which',
  'clear',
  'touch',
  'head',
  'help',
  'jobs',
  'tail',
  'wc',
  'basename',
  'dirname',
  'realpath',
  'seq',
  'sleep',
  'true',
  'false',
  'printf',
  'cp',
  'mv',
  'npx',
] as const;

/**
 * The ones a POSIX machine has as program files (`/bin`, `/usr/bin`,
 * `/usr/local/bin`); `cd`, `help`, `jobs` are the shell's alone.
 */
export const SHELL_RUN_PROGRAM_NAMES: ReadonlySet<string> = new Set(
  CORE_COMMAND_NAMES.filter((name) => name !== 'cd' && name !== 'help' && name !== 'jobs'),
);

/**
 * The commands `/bin/sh` (dash) runs as builtins whatever `PATH` holds
 * (measured: dash `type` on Linux); `kill` is a program a host provides.
 */
export const DASH_BUILTIN_NAMES: ReadonlySet<string> = new Set([
  'cd',
  'echo',
  'false',
  'jobs',
  'kill',
  'printf',
  'pwd',
  'true',
]);

/**
 * POSIX shell builtins this shell lacks (npm scripts use them): a named
 * refusal, never `command not found` — 127 would read as a missing program,
 * and `[ … ] && a || b` would branch on it.
 */
export const MISSING_BUILTIN_NAMES: ReadonlySet<string> = new Set([
  '.',
  '[',
  'alias',
  'break',
  'command',
  'continue',
  'eval',
  'exec',
  'exit',
  'export',
  'getopts',
  'hash',
  'local',
  'read',
  'readonly',
  'return',
  'set',
  'shift',
  'source',
  'test',
  'times',
  'trap',
  'type',
  'ulimit',
  'umask',
  'unalias',
  'unset',
  'wait',
]);
