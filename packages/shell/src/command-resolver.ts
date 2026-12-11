/**
 * One command-selection authority for execution and live discovery (ADR-0362).
 *
 * Terminal: registered commands win. Explicit paths address regular VFS files
 * directly; bare names search the `PATH` of the command's environment (POSIX),
 * then the ancestor `node_modules/.bin` directories (rifty's older lookup, kept
 * last so a typed command resolves as before).
 * `/bin/sh` (dash): its builtins win; every other registered command is a
 * program file in each program dir, found in `PATH` order beside VFS files.
 * Every lookup reads the current filesystem — installs and cwd changes are
 * visible immediately. A `.bin` entry may be a link (`../pkg/cli.js`, as npm
 * writes it): it is found through the link and handed on by its own path, as
 * bash execs a PATH hit; the executable bit is carried, not enforced (ADR-0596).
 */

import { type FsSync, isAbsolute, joinPath, normalizePath } from '@riftydev/vfs';
import { walkPath } from '@riftydev/vfs/internal';
import {
  CORE_COMMAND_NAMES,
  DASH_BUILTIN_NAMES,
  SHELL_RUN_PROGRAM_NAMES,
} from './command-names.ts';
import {
  isProgramDir,
  lacksInterpreter,
  pathDirectories,
  pathKind,
  programDirName,
} from './executable-file.ts';
import type { ShellCommand } from './types.ts';

export type CommandResolution =
  | { readonly kind: 'registered'; readonly command: ShellCommand }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly source: 'direct' | 'path' | 'bin';
    }
  | {
      readonly kind: 'miss';
      readonly reason: 'bare' | 'missing-path' | 'not-directory' | 'directory';
    };

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash <= 0 ? '/' : path.slice(0, slash);
}

/** A regular file is at `path` (absent or a non-file: `false`). */
function regularFile(fs: FsSync, path: string): boolean {
  try {
    return fs.statSync(path).isFile;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

export class CommandResolver {
  constructor(
    private readonly registered: ReadonlyMap<string, ShellCommand>,
    private readonly fileSystem: () => FsSync,
    /** `/bin/sh`'s search (dash `execvp`): `PATH` only, past a file whose interpreter is absent. */
    private readonly binSh = false,
  ) {}

  resolve(
    name: string,
    cwd: string,
    env: Readonly<Record<string, string>> = {},
  ): CommandResolution {
    if (this.binSh) return this.resolveBinSh(name, cwd, env);
    const command = this.registered.get(name);
    if (command) return { kind: 'registered', command };

    if (name.includes('/')) return this.resolveDirect(name, cwd);
    const found = this.resolvePath(name, cwd, env);
    if (found !== null) return found;
    return this.resolveBin(name, cwd);
  }

  /** A registered command that is also a program file (`cat`, `echo`, `node`, `ps`); not `cd`, `help`. */
  private program(name: string): ShellCommand | undefined {
    const command = this.registered.get(name);
    if (command === undefined) return undefined;
    const own = (CORE_COMMAND_NAMES as readonly string[]).includes(name);
    return !own || SHELL_RUN_PROGRAM_NAMES.has(name) ? command : undefined;
  }

  private resolveBinSh(
    name: string,
    cwd: string,
    env: Readonly<Record<string, string>>,
  ): CommandResolution {
    const builtin = DASH_BUILTIN_NAMES.has(name) ? this.registered.get(name) : undefined;
    if (builtin) return { kind: 'registered', command: builtin };
    if (name.includes('/')) {
      const direct = this.resolveDirect(name, cwd);
      if (direct.kind !== 'miss' || direct.reason !== 'missing-path') return direct;
      const path = normalizePath(isAbsolute(name) ? name : joinPath(cwd, name));
      const exact = this.registered.get(path);
      if (exact) return { kind: 'registered', command: exact };
      const program = this.program(programDirName(path) ?? '');
      return program ? { kind: 'registered', command: program } : direct;
    }
    if (name === '') return { kind: 'miss', reason: 'bare' };
    const program = this.program(name);
    const fs = this.fileSystem();
    for (const dir of pathDirectories(env.PATH ?? '', cwd)) {
      const candidate = joinPath(dir, name);
      const found = pathKind(fs, candidate);
      if (found === 'file') {
        if (!lacksInterpreter(fs, candidate))
          return { kind: 'file', path: candidate, source: 'path' };
      } else if (found === 'absent' && program && isProgramDir(dir, name)) {
        // A directory there is execve's EACCES: it shadows the program, the search goes on.
        return { kind: 'registered', command: program };
      }
    }
    return { kind: 'miss', reason: 'bare' };
  }

  /** POSIX `PATH` search; `null` when `PATH` is unset or holds no such file. */
  resolvePath(
    name: string,
    cwd: string,
    env: Readonly<Record<string, string>>,
  ): CommandResolution | null {
    const path = env.PATH;
    if (name === '' || path === undefined) return null;
    const fs = this.fileSystem();
    for (const dir of pathDirectories(path, cwd)) {
      const candidate = joinPath(dir, name);
      if (regularFile(fs, candidate)) return { kind: 'file', path: candidate, source: 'path' };
    }
    return null;
  }

  resolveBin(name: string, cwd: string): CommandResolution {
    if (name === '') return { kind: 'miss', reason: 'bare' };

    const fs = this.fileSystem();
    let dir = normalizePath(cwd);
    for (;;) {
      const candidate = joinPath(dir, 'node_modules', '.bin', name);
      if (regularFile(fs, candidate)) return { kind: 'file', path: candidate, source: 'bin' };
      if (dir === '/') return { kind: 'miss', reason: 'bare' };
      dir = parentPath(dir);
    }
  }

  names(cwd: string): readonly string[] {
    const names = new Set(this.registered.keys());
    const fs = this.fileSystem();
    let dir = normalizePath(cwd);
    for (;;) {
      const binDir = joinPath(dir, 'node_modules', '.bin');
      try {
        for (const entry of fs.readdirSync(binDir)) {
          const file =
            entry.isFile ||
            (entry.isSymbolicLink === true &&
              fs.statSyncOrNull(joinPath(binDir, entry.name))?.isFile === true);
          if (file) names.add(entry.name);
        }
      } catch (error) {
        const code = errorCode(error);
        if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      }
      if (dir === '/') return [...names].sort();
      dir = parentPath(dir);
    }
  }

  private resolveDirect(name: string, cwd: string): CommandResolution {
    // `./link/../bin` as execve(2) takes it: `..` after a link physically (ADR-0596).
    const path = walkPath(isAbsolute(name) ? name : `${cwd}/${name}`);
    try {
      const stat = this.fileSystem().statSync(path);
      if (stat.isFile) return { kind: 'file', path, source: 'direct' };
      if (stat.isDirectory) return { kind: 'miss', reason: 'directory' };
      throw new Error(`Unsupported VFS entry type: ${path}`);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT') return { kind: 'miss', reason: 'missing-path' };
      if (code === 'ENOTDIR') return { kind: 'miss', reason: 'not-directory' };
      throw error;
    }
  }
}
