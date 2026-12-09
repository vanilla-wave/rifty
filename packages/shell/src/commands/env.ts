/**
 * `env [-i] [-u NAME]… [NAME=value]… [command [args]]` (GNU coreutils): run
 * `command` with the changed environment, found as env's `execvp` finds it on
 * that environment's `PATH`; with no command, print the environment. Any other
 * option is a named refusal.
 */

import { NotImplementedError } from '@riftydev/io';
import { type FsSync, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import { SHELL_RUN_PROGRAM_NAMES } from '../command-names.ts';
import {
  DEFAULT_PATH,
  envMissMessage,
  isProgramDir,
  lacksInterpreter,
  pathDirectories,
  pathKind,
  programDirName,
  runFile,
} from '../executable-file.ts';
import type { CommandContext, ShellCommand, ShellCommandResult } from '../types.ts';

export interface EnvPrograms {
  /** A host's own program (`node`, `ps` …): a file in each program dir, as the shell's. */
  readonly host: (name: string) => ShellCommand | undefined;
  /** This shell's program commands (`echo`, `ls` …): found in a program directory on `PATH`. */
  readonly shell: (name: string) => ShellCommand | undefined;
  readonly fileSystem: () => FsSync;
  readonly execBin?: (
    path: string,
    args: string[],
    ctx: CommandContext,
  ) => Promise<ShellCommandResult>;
  readonly assertCommand?: (name: string, args: readonly string[]) => void;
}

/** Builtins the shell lacks that a POSIX machine also has as program files (coreutils). */
const PROGRAM_FILE_BUILTINS = new Set(['test', '[']);

/** env's `execvp`: shell-only builtins (`cd` …) are no programs; a miss is 127. */
async function execvp(
  programs: EnvPrograms,
  name: string,
  args: string[],
  ctx: CommandContext,
): Promise<ShellCommandResult> {
  programs.assertCommand?.(name, args);
  const fs = programs.fileSystem();
  const run = (path: string): Promise<ShellCommandResult> => {
    if (programs.execBin) {
      const node = programs.host('node') ?? programs.shell('node');
      return runFile(fs, programs.execBin, node, name, path, args, ctx);
    }
    ctx.stderr.write(`env: '${name}': no Node executor configured\n`);
    return Promise.resolve(126);
  };
  const program = (file: string): ShellCommand | undefined =>
    programs.host(file) ?? (SHELL_RUN_PROGRAM_NAMES.has(file) ? programs.shell(file) : undefined);
  let denied = false;
  if (name.includes('/')) {
    const path = normalizePath(isAbsolute(name) ? name : joinPath(ctx.cwd, name));
    const found = pathKind(fs, path);
    if (found === 'file') return run(path);
    denied = found === 'other';
    const own = denied ? undefined : (programs.host(path) ?? program(programDirName(path) ?? ''));
    if (own) return own(args, ctx);
  } else if (name !== '') {
    if (PROGRAM_FILE_BUILTINS.has(name)) {
      // `/usr/bin/test` exists on a POSIX machine: never a silent miss (shell.md).
      throw new NotImplementedError(
        'shell.builtin',
        `env ${name}: '${name}' is not implemented by rifty's sh, as a builtin or a program`,
      );
    }
    const own = program(name);
    for (const dir of pathDirectories(ctx.env.PATH ?? DEFAULT_PATH, ctx.cwd)) {
      const path = joinPath(dir, name);
      const found = pathKind(fs, path);
      if (found === 'file') {
        if (!lacksInterpreter(fs, path)) return run(path);
      } else if (found === 'other') {
        // execvp's EACCES: remembered, the search goes on; it shadows the dir's program.
        denied = true;
      } else if (own && isProgramDir(dir, name)) {
        return own(args, ctx);
      }
    }
  }
  ctx.stderr.write(envMissMessage(name, denied, 'env'));
  return denied ? 126 : 127;
}

export function envCmd(programs: EnvPrograms): ShellCommand {
  return async (args, ctx) => {
    let env: Record<string, string> = { ...ctx.env };
    const unset = (name: string): boolean => {
      if (name === '' || name.includes('=')) {
        ctx.stderr.write(`env: cannot unset '${name}': Invalid argument\n`);
        return false;
      }
      delete env[name];
      return true;
    };
    let i = 0;
    for (; i < args.length; i++) {
      const arg = args[i]!;
      if (arg === '--') {
        i++;
        break;
      }
      if (arg === '-i' || arg === '-' || arg === '--ignore-environment') {
        env = {};
      } else if (arg === '-u' || arg === '--unset') {
        const name = args[++i];
        if (name === undefined) {
          ctx.stderr.write(`env: option requires an argument -- 'u'\n`);
          return 125;
        }
        if (!unset(name)) return 125;
      } else if (arg.startsWith('--unset=')) {
        if (!unset(arg.slice('--unset='.length))) return 125;
      } else if (/^-u./u.test(arg)) {
        if (!unset(arg.slice(2))) return 125;
      } else if (arg.startsWith('-')) {
        throw new NotImplementedError(
          'shell.env.option',
          `env ${arg}: rifty's env takes -i, -u NAME, NAME=value and a command only`,
        );
      } else {
        break;
      }
    }
    for (; i < args.length; i++) {
      const eq = args[i]!.indexOf('=');
      if (eq <= 0) break;
      env[args[i]!.slice(0, eq)] = args[i]!.slice(eq + 1);
    }
    const name = args[i];
    if (name === undefined) {
      for (const [k, v] of Object.entries(env)) ctx.stdout.write(`${k}=${v}\n`);
      return 0;
    }
    return execvp(programs, name, args.slice(i + 1), { ...ctx, env });
  };
}
