import { type FsSync, joinPath } from '@riftydev/vfs';
import { containsPath } from './owner-vfs-applied-journal.ts';

/**
 * Which revisions can change SCM's answer (`status`, branch, log) for the repo at `root`.
 * A path outside the repo, or under a directory `git status` never descends into, cannot.
 * Skipped directories are remembered until the next refresh: what decides them (`.gitignore`
 * files, `.git`) is only ever written at a path that forces that refresh — unless Git reads its
 * metadata through a link (Git follows a `.git` link or `gitdir:` file): its bytes then live at paths the reach
 * cannot tie to the repo, so nothing is skipped.
 */
export interface ScmRevisionReach {
  /** Paths that may change the answer, or `'all'` (unbounded reach, Git metadata, a
   * `.gitignore`, the root): those also drop what was remembered. */
  candidates(reach: readonly string[] | null): readonly string[] | 'all';
  /** Inside a consistent read: no candidate can change the answer. */
  unreported(candidates: readonly string[]): Promise<boolean>;
  /** A refresh is reading the tree. */
  forget(): void;
}

type TreeFs = Pick<FsSync, 'lstatSync' | 'readdirSync'>;

function linkBelow(fs: TreeFs, dir: string): boolean {
  return fs
    .readdirSync(dir)
    .some(
      (entry) =>
        entry.isSymbolicLink === true ||
        (entry.isDirectory && linkBelow(fs, joinPath(dir, entry.name))),
    );
}

/** Git may read metadata outside `gitDir`: it is a link or a `gitdir:` file, or holds a link. */
export function gitDirIndirect(fs: TreeFs, gitDir: string): boolean {
  try {
    const stat = fs.lstatSync(gitDir);
    return !stat.isDirectory || linkBelow(fs, gitDir);
  } catch (error) {
    // Absent: no repository metadata to read. Anything else proves nothing.
    return !(error instanceof Error && 'code' in error && error.code === 'ENOENT');
  }
}

export function createScmRevisionReach(
  root: string,
  statusSkips: (relativePath: string) => Promise<boolean>,
  metadataLinked: () => boolean,
): ScmRevisionReach {
  const skipped = new Set<string>();
  // Probed once until the next refresh or `'all'` (every link into `.git` is written there).
  let linked: boolean | null = null;

  /** Repo-relative path and its prefixes top-down, or a verdict that needs no Git read. */
  const classify = (path: string): 'outside' | 'skipped' | 'all' | readonly string[] => {
    if (containsPath(path, root)) return 'all';
    if (!containsPath(root, path)) return 'outside';
    const relative = path.slice(root.length + 1);
    if (relative === '.git' || relative.startsWith('.git/')) return 'all';
    const segments = relative.split('/');
    const prefixes = segments.map((_, index) => segments.slice(0, index + 1).join('/'));
    if (prefixes.slice(0, -1).some((prefix) => skipped.has(prefix))) return 'skipped';
    // Ignore rules are read even from an ignored `.gitignore`.
    if (segments.at(-1) === '.gitignore') return 'all';
    return skipped.has(relative) ? 'skipped' : prefixes;
  };

  return Object.freeze({
    candidates(reach: readonly string[] | null) {
      const found: string[] = [];
      for (const path of reach ?? [root]) {
        const verdict = classify(path);
        if (verdict === 'all') {
          skipped.clear();
          linked = null;
          return 'all';
        }
        linked ??= metadataLinked();
        if (linked) return 'all';
        if (typeof verdict !== 'string') found.push(path);
      }
      return Object.freeze(found);
    },
    async unreported(candidates: readonly string[]) {
      const reported = new Set<string>();
      for (const path of candidates) {
        const verdict = classify(path);
        if (verdict === 'all') return false;
        if (typeof verdict === 'string') continue;
        let pruned = false;
        for (const prefix of verdict) {
          if (reported.has(prefix)) continue;
          if (await statusSkips(prefix)) {
            skipped.add(prefix);
            pruned = true;
            break;
          }
          reported.add(prefix);
        }
        if (!pruned) return false;
      }
      return true;
    },
    forget() {
      skipped.clear();
      linked = null;
    },
  });
}
