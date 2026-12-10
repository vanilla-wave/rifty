/**
 * Exact `statusMatrix` fast-path for untracked worktree subtrees and cached
 * ignore-file reads (one-operation scope, never persisted across calls).
 *
 * Preserves 100% isomorphic-git `statusMatrix({ refresh: false })` semantics
 * and ADR-0357 exact-read-failure propagation while avoiding O(files * depth)
 * repeated `.gitignore` / `.git/info/exclude` probes and per-file WalkerEntry
 * allocations across large untracked directories such as `node_modules/`.
 */
import git, { type FsClient, type WalkerEntry } from 'isomorphic-git';
import { absentOnProbe } from './exact-read-failures.ts';
import { type GitDirent, type GitFs, getGitFsReaddirWithTypes } from './fs-adapter.ts';
import { isGitStatusMatrixCode } from './status.ts';
import type { StatusEntry } from './types.ts';

const NATIVE_STATUS_MATRIX = git.statusMatrix;

export type StatusMatrixRow = [string, 0 | 1, 0 | 1 | 2, 0 | 1 | 2 | 3];

const ABSENT = Symbol('absent');
const CACHED_ENOENT = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });

function isIgnoreMetadataPath(path: string): boolean {
  return path.endsWith('/.gitignore') || path.endsWith('/.git/info/exclude');
}

function hasActiveIgnoreRules(content: string | null): boolean {
  if (content === null || content.length === 0) return false;
  let start = 0;
  while (start < content.length) {
    let end = content.indexOf('\n', start);
    if (end === -1) end = content.length;
    let lineEnd = end;
    if (lineEnd > start && content.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    if (lineEnd > start && content.charCodeAt(start) !== 35 /* '#' */) return true;
    start = end + 1;
  }
  return false;
}

function joinPath(base: string, rel: string): string {
  return base === '/' ? `/${rel}` : `${base}/${rel}`;
}

/** Per-operation read cache for `.gitignore` and `.git/info/exclude` probes only. */
function createCachedIgnoreFs(base: GitFs): {
  readonly fs: FsClient;
  readonly readIgnoreText: (path: string) => Promise<string | null>;
} {
  const ignoreCache = new Map<string, string | typeof ABSENT>();
  const inner = base.promises;

  const readIgnoreText = async (path: string): Promise<string | null> => {
    const cached = ignoreCache.get(path);
    if (cached !== undefined) return cached === ABSENT ? null : cached;
    try {
      const value = await inner.readFile(path, 'utf8');
      const text = typeof value === 'string' ? value : new TextDecoder().decode(value);
      ignoreCache.set(path, text);
      return text;
    } catch (error) {
      absentOnProbe(error);
      ignoreCache.set(path, ABSENT);
      return null;
    }
  };

  const promises: GitFs['promises'] = {
    async readFile(p, opts) {
      if (typeof p === 'string' && isIgnoreMetadataPath(p)) {
        const encoding = typeof opts === 'string' ? opts : opts?.encoding;
        if (encoding === 'utf8') {
          const text = await readIgnoreText(p);
          if (text === null) throw CACHED_ENOENT;
          return text;
        }
      }
      return inner.readFile(p, opts);
    },
    writeFile: (p, data, opts) => inner.writeFile(p, data, opts),
    unlink: (p) => inner.unlink(p),
    readdir: (p) => inner.readdir(p),
    mkdir: (p) => inner.mkdir(p),
    rmdir: (p) => inner.rmdir(p),
    stat: (p) => inner.stat(p),
    lstat: (p) => inner.lstat(p),
    readlink: (p) => inner.readlink(p),
    symlink: (target, p) => inner.symlink(target, p),
    chmod: (p, mode) => inner.chmod(p, mode),
  };

  return { fs: { promises } as unknown as FsClient, readIgnoreText };
}

/** Exact replacement for `git.statusMatrix({ fs, dir, refresh: false })`. */
export async function fastStatusMatrix(
  carrierFs: GitFs,
  dir: string,
): Promise<readonly StatusMatrixRow[]> {
  const { fs, readIgnoreText } = createCachedIgnoreFs(carrierFs);
  const readdirWithTypes = getGitFsReaddirWithTypes(carrierFs);
  const cache: Record<string, unknown> = {};

  const listDir = async (absPath: string): Promise<readonly GitDirent[]> => {
    if (readdirWithTypes !== undefined) return await readdirWithTypes(absPath);
    const names = await carrierFs.promises.readdir(absPath);
    const out = new Array<GitDirent>(names.length);
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i]!;
      const s = await carrierFs.promises.lstat(joinPath(absPath, name));
      out[i] = { name, isFile: s.isFile(), isDirectory: s.isDirectory() };
    }
    return out;
  };

  const dirHasRules = new Map<string, boolean>();
  const excludeHasRules = hasActiveIgnoreRules(
    await readIgnoreText(joinPath(dir, '.git/info/exclude')),
  );

  const checkDirRules = async (relDir: string): Promise<boolean> => {
    const cached = dirHasRules.get(relDir);
    if (cached !== undefined) return cached;
    const absIgnore =
      relDir === '.' ? joinPath(dir, '.gitignore') : joinPath(dir, `${relDir}/.gitignore`);
    const active = hasActiveIgnoreRules(await readIgnoreText(absIgnore));
    dirHasRules.set(relDir, active);
    return active;
  };

  const hasAncestorIgnoreRules = async (relPath: string): Promise<boolean> => {
    if (excludeHasRules) return true;
    if (await checkDirRules('.')) return true;
    let slash = relPath.indexOf('/');
    while (slash !== -1) {
      if (await checkDirRules(relPath.slice(0, slash))) return true;
      slash = relPath.indexOf('/', slash + 1);
    }
    return false;
  };

  const untrackedRows: StatusMatrixRow[] = [];

  const walkUntrackedWithIgnore = async (relDir: string): Promise<void> => {
    const entries = await listDir(joinPath(dir, relDir));
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const childRel = `${relDir}/${entry.name}`;
      if (await git.isIgnored({ fs, dir, filepath: childRel })) continue;
      if (entry.isDirectory) {
        await walkUntrackedWithIgnore(childRel);
      } else if (entry.isFile) {
        untrackedRows.push([childRel, 0, 2, 0]);
      }
    }
  };

  const walkUntrackedNoAncestorRules = async (rootRelDir: string): Promise<void> => {
    const stack: string[] = [rootRelDir];
    while (stack.length > 0) {
      const relDir = stack.pop()!;
      const absDir = joinPath(dir, relDir);
      const entries = await listDir(absDir);
      let hasLocalGitignore = false;
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i]!.name === '.gitignore' && entries[i]!.isFile) {
          hasLocalGitignore = true;
          break;
        }
      }
      if (hasLocalGitignore) {
        const active = await checkDirRules(relDir);
        if (active) {
          for (const entry of entries) {
            if (entry.name === '.git') continue;
            const childRel = `${relDir}/${entry.name}`;
            if (await git.isIgnored({ fs, dir, filepath: childRel })) continue;
            if (entry.isDirectory) {
              await walkUntrackedWithIgnore(childRel);
            } else if (entry.isFile) {
              untrackedRows.push([childRel, 0, 2, 0]);
            }
          }
          continue;
        }
      }
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!;
        if (entry.name === '.git') continue;
        const childRel = `${relDir}/${entry.name}`;
        if (entry.isDirectory) {
          stack.push(childRel);
        } else if (entry.isFile) {
          untrackedRows.push([childRel, 0, 2, 0]);
        }
      }
    }
  };

  const workdir = (
    git.WORKDIR as unknown as (opts?: { refresh?: boolean }) => ReturnType<typeof git.WORKDIR>
  )({ refresh: false });

  const walked = (await git.walk({
    fs,
    dir,
    cache,
    trees: [git.TREE({ ref: 'HEAD' }), workdir, git.STAGE()],
    map: async (
      filepath: string,
      entries: (WalkerEntry | null)[] | null,
    ): Promise<StatusMatrixRow | null | undefined> => {
      const [head, workdir, stage] = entries ?? [null, null, null];
      if (!head && !stage && workdir) {
        if (filepath === '.git') return null;
        const ancestorRules = await hasAncestorIgnoreRules(filepath);
        if (ancestorRules) {
          if (await git.isIgnored({ fs, dir, filepath })) return null;
        } else if (filepath !== '.' && (await workdir.type()) === 'tree') {
          await walkUntrackedNoAncestorRules(filepath);
          return null;
        }
      }

      const [headType, workdirType, stageType] = await Promise.all([
        head ? head.type() : null,
        workdir ? workdir.type() : null,
        stage ? stage.type() : null,
      ]);

      const isBlob = headType === 'blob' || workdirType === 'blob' || stageType === 'blob';
      if ((headType === 'tree' || headType === 'special') && !isBlob) return undefined;
      if (headType === 'commit') return null;
      if ((workdirType === 'tree' || workdirType === 'special') && !isBlob) return undefined;
      if (stageType === 'commit') return null;
      if ((stageType === 'tree' || stageType === 'special') && !isBlob) return undefined;

      const headOid = headType === 'blob' && head ? await head.oid() : undefined;
      const stageOid = stageType === 'blob' && stage ? await stage.oid() : undefined;
      let workdirOid: string | undefined;
      if (headType !== 'blob' && workdirType === 'blob' && stageType !== 'blob') {
        workdirOid = '42';
      } else if (workdirType === 'blob' && workdir) {
        workdirOid = await workdir.oid();
      }
      const vals = [undefined, headOid, workdirOid, stageOid];
      const h = vals.indexOf(headOid) as 0 | 1;
      const w = vals.indexOf(workdirOid) as 0 | 1 | 2;
      const s = vals.indexOf(stageOid) as 0 | 1 | 2 | 3;
      return [filepath, h, w, s];
    },
  })) as StatusMatrixRow[] | undefined;

  const combined: StatusMatrixRow[] = walked ? [...walked] : [];
  if (untrackedRows.length > 0) {
    for (let i = 0; i < untrackedRows.length; i += 1) combined.push(untrackedRows[i]!);
    combined.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  return combined;
}

/** Exact `Git.status()` implementation, honoring spies on `git.statusMatrix`. */
export async function readGitStatus(carrierFs: GitFs, dir: string): Promise<StatusEntry[]> {
  const matrix =
    git.statusMatrix !== NATIVE_STATUS_MATRIX
      ? await git.statusMatrix({ fs: carrierFs as unknown as FsClient, dir, refresh: false })
      : await fastStatusMatrix(carrierFs, dir);
  return matrix.map(([filepath, head, workdir, stage]): StatusEntry => {
    const rawStatusMatrixCode = `${head}${workdir}${stage}`;
    return isGitStatusMatrixCode(rawStatusMatrixCode)
      ? { kind: 'supported', filepath, status: rawStatusMatrixCode }
      : { kind: 'unsupported', filepath, rawStatusMatrixCode };
  });
}
