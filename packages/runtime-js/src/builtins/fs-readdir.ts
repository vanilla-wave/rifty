/**
 * `readdir` with `recursive`, as Node 24 walks it: `readdirSync` and the callback breadth first
 * (lib/fs.js), `promises.readdir` from a stack, each child read as it is found
 * (lib/internal/fs/promises.js). A child is `path.join`ed (a `..` after a link collapsed by name,
 * then walked); a listed name is `path.relative` to the path given. A link to a directory is
 * descended, except by the promise form with `withFileTypes` (`dirent.isDirectory()` only).
 */
import type { VfsDirent } from '@riftydev/vfs';
import { withSyscall } from './fs-errors.ts';
import { resolvePath } from './fs-path.ts';
import { Dirent } from './fs-stats.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { join, relative } from './path.ts';

const read = (path: string): readonly VfsDirent[] =>
  withSyscall('scandir', path, () => syncMirror().readdirSync(resolvePath(path)));

/** `binding.internalModuleStat(path) === 1`: a directory, a link followed; any error is not. */
function isDir(path: string): boolean {
  try {
    return syncMirror().statSync(resolvePath(path)).isDirectory;
  } catch {
    return false;
  }
}

const dirent = (parentPath: string, d: VfsDirent): Dirent =>
  new Dirent({
    name: d.name,
    isFile: d.isFile,
    isDirectory: d.isDirectory,
    isSymbolicLink: d.isSymbolicLink,
    parentPath,
  });

export function readdirRecursive(
  base: string,
  withFileTypes: boolean,
  promise: boolean,
): string[] | Dirent[] {
  const names: string[] = [];
  const dirents: Dirent[] = [];
  const take = (path: string, d: VfsDirent): string | null => {
    const full = join(path, d.name);
    if (withFileTypes) dirents.push(dirent(path, d));
    else names.push(relative(base, full));
    const descend = withFileTypes ? d.isDirectory || (!promise && isDir(full)) : isDir(full);
    return descend ? full : null;
  };
  if (promise) {
    const stack: [string, readonly VfsDirent[]][] = [[base, read(base)]];
    for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
      for (const d of top[1]) {
        const full = take(top[0], d);
        if (full !== null) stack.push([full, read(full)]);
      }
    }
  } else {
    const queue = [base];
    for (let i = 0; i < queue.length; i++) {
      const path = queue[i] as string;
      for (const d of read(path)) {
        const full = take(path, d);
        if (full !== null) queue.push(full);
      }
    }
  }
  return withFileTypes ? dirents : names;
}
