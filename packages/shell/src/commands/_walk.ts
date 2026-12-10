/**
 * Shared recursive tree-walker backing `grep -r` and `find` (Q-2026-06-06-401).
 *
 * Adapts the FIELD-form {@link VfsDirent} (`.isDirectory` is a boolean, never a
 * method) — distinct from runtime-js's METHOD-form Dirent. Imports `@riftydev/vfs`
 * only; pulling the legacy runtime-js walker here would be a reverse-import.
 */

import { type FsSync, syncMirror } from '@riftydev/vfs';

/** One visited node. `root` itself is never yielded; direct children are depth 1. */
export interface WalkEntry {
  /** Absolute VFS path. */
  path: string;
  /** Final path segment. */
  name: string;
  /** A directory; under `follow`, a link to one too. */
  isDirectory: boolean;
  /** The entry itself is a symbolic link (ADR-0596). */
  isSymbolicLink: boolean;
  /** `follow` only: a directory already open above it (a link loop) — not descended. */
  loop?: true;
  /** 1-based distance from `root`. */
  depth: number;
}

/**
 * Depth-first walk of `root`, excluding `root` itself. Within each directory,
 * `readdirSync` entries are sorted by name ascending for determinism, then
 * recursed depth-first. Files and links are always yielded; directories only when
 * `includeDirs`. `maxDepth` bounds how deep the walk descends (entries at
 * `maxDepth` are yielded but their children are not visited).
 *
 * A link is a leaf (`find -P`, `grep -r`): never descended, so no loop. With `follow`
 * (`grep -R`) a link is taken as what it names; a directory whose real path is already
 * open above it is yielded with `loop` and not descended. A dangling link stays a
 * non-directory link.
 *
 * A {@link VfsError} from a missing/invalid `root` propagates — callers map it
 * to the command's stderr + exit code.
 *
 * @param root Absolute VFS directory to walk.
 * @param opts `maxDepth` descent cap; `includeDirs` to also yield directories; `follow` links.
 */
export function* walk(
  root: string,
  opts: { maxDepth?: number; includeDirs?: boolean; follow?: boolean } = {},
  fs: FsSync = syncMirror(),
): Generator<WalkEntry> {
  const maxDepth = opts.maxDepth ?? Number.POSITIVE_INFINITY;
  const includeDirs = opts.includeDirs ?? false;
  const follow = opts.follow ?? false;
  /** Real paths of the directories open on the current branch (`follow` only). */
  const open = new Set<string>();

  function* descend(dir: string, depth: number): Generator<WalkEntry> {
    const real = follow ? fs.realpathSync(dir) : '';
    open.add(real);
    const entries = [...fs.readdirSync(dir)].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      // Appended, never normalized: a `..` in `root` stays for the view to take physically.
      const path = dir === '/' ? `/${entry.name}` : `${dir}/${entry.name}`;
      const isSymbolicLink = entry.isSymbolicLink === true;
      const isDirectory =
        isSymbolicLink && follow
          ? fs.statSyncOrNull(path)?.isDirectory === true
          : entry.isDirectory;
      const base = { path, name: entry.name, isSymbolicLink, depth };
      if (!isDirectory) {
        yield { ...base, isDirectory: false };
        continue;
      }
      if (follow && open.has(fs.realpathSync(path))) {
        yield { ...base, isDirectory: true, loop: true };
        continue;
      }
      if (includeDirs) yield { ...base, isDirectory: true };
      if (depth < maxDepth) yield* descend(path, depth + 1);
    }
    open.delete(real);
  }

  yield* descend(root, 1);
}
