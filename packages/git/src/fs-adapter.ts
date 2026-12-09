/**
 * VFS→isomorphic-git filesystem adapter. Exposes a rifty namespace as the
 * `fs` object isomorphic-git expects (a `.promises` API).
 *
 * Over an {@link FsSync} namespace view (ADR-0596) links and permission bits are carried: `lstat`
 * reports a link (`120000`, blob = target), `stat`/`lstat` give the real mode, `symlink`/`chmod`/
 * `writeFile({ mode })` write them. Over a plain async {@link Vfs} (no link/mode surface) the
 * pre-ADR-0596 caveats stay: file `100644`, dir `040755`, `lstat` follows, `symlink` EPERM.
 *
 * `ino` is derived from the file's mtime (the VFS has no inode concept). This is
 * load-bearing for change-detection: isomorphic-git's racy-clean index shortcut
 * (`compareStats`) compares mtime only at SECOND granularity but compares `ino`
 * EXACTLY — so deriving `ino` from the full-precision mtime makes a sub-second
 * content edit visible (paired with the VFS's strictly-monotonic write mtime),
 * instead of being silently trusted as unchanged. See ADR-0167 +
 * packages/vfs/src/mtime-monotonic.test.ts.
 */
import { type FsStat, type FsSync, type Vfs, normalizePath } from '@riftydev/vfs';

/** Stat shape isomorphic-git consumes — POSIX fields + Node-style methods. */
export interface GitStat {
  type: 'file' | 'dir' | 'symlink';
  mode: number;
  size: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
  uid: number;
  gid: number;
  dev: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/** The `fs` object isomorphic-git binds to (`.promises` API only). */
export interface GitFs {
  promises: {
    // Node's fs.readFile accepts the encoding as EITHER a string (`'utf8'`) or an
    // options object (`{ encoding: 'utf8' }`); isomorphic-git's gitignore manager
    // uses the string form, so both must be honored (else ignore rules silently
    // never parse → `.gitignore` is ignored). See readFile impl below.
    readFile(p: string, opts?: { encoding?: 'utf8' } | 'utf8'): Promise<Uint8Array | string>;
    /** `opts`: Node's — an encoding string or `{ mode?, encoding? }`. */
    writeFile(p: string, data: Uint8Array | string, opts?: unknown): Promise<void>;
    unlink(p: string): Promise<void>;
    readdir(p: string): Promise<string[]>;
    mkdir(p: string): Promise<void>;
    rmdir(p: string): Promise<void>;
    stat(p: string): Promise<GitStat>;
    lstat(p: string): Promise<GitStat>;
    readlink(p: string): Promise<string>;
    symlink(target: string, p: string): Promise<void>;
    chmod(p: string, mode: number): Promise<void>;
  };
}

// Async-Vfs caveat: no mode surface (ADR-0167).
const FILE_MODE = 0o100644;
const DIR_MODE = 0o040755;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
/** git creates with 0o666/0o777 & ~umask; the default umask (`umask` → 0022). */
const UMASK = 0o022;

function makeStat(isDir: boolean, size: number, mtime: number, ino: number): GitStat {
  return {
    type: isDir ? 'dir' : 'file',
    mode: isDir ? DIR_MODE : FILE_MODE,
    size,
    ino,
    mtimeMs: mtime,
    ctimeMs: mtime,
    uid: 0,
    gid: 0,
    dev: 0,
    isFile: () => !isDir,
    isDirectory: () => isDir,
    isSymbolicLink: () => false,
  };
}

function makeError(message: string, code: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string };
  e.code = code;
  return e;
}

function enoent(p: string): Error & { code: string } {
  return makeError(`ENOENT: no such file or directory, '${p}'`, 'ENOENT');
}

const MAX_UINT32 = 2 ** 32;

/** ino derived from mtime — changes whenever content is (over)written. */
function mtimeToIno(mtime: number): number {
  return Math.floor(mtime) % MAX_UINT32;
}

/**
 * `source`: the namespace {@link FsSync} view (links + modes carried), or a plain async {@link Vfs}
 * (legacy, see module doc).
 */
export function vfsToGitFs(source: Vfs | FsSync): GitFs {
  return 'lstatSync' in source ? fsSyncToGitFs(source) : asyncVfsToGitFs(source);
}

function asyncVfsToGitFs(vfs: Vfs): GitFs {
  const stat = async (p: string): Promise<GitStat> => {
    if (!(await vfs.exists(p))) throw enoent(p);
    const s = await vfs.stat(p);
    return makeStat(s.isDirectory, s.size, s.mtime, mtimeToIno(s.mtime));
  };

  return {
    promises: {
      async readFile(p, opts) {
        if (!(await vfs.exists(p))) throw enoent(p);
        const bytes = await vfs.readFile(p);
        // Encoding may arrive as `'utf8'` OR `{ encoding: 'utf8' }` (both are valid
        // Node fs.readFile calls); iso-git's ignore manager passes the string form.
        const encoding = typeof opts === 'string' ? opts : opts?.encoding;
        return encoding === 'utf8' ? new TextDecoder().decode(bytes) : bytes;
      },
      async writeFile(p, data) {
        await vfs.writeFile(p, data);
      },
      async unlink(p) {
        await vfs.rm(p);
      },
      async readdir(p) {
        if (!(await vfs.exists(p))) throw enoent(p);
        return (await vfs.readdir(p)).map((d) => d.name);
      },
      async mkdir(p) {
        await vfs.mkdir(p);
      },
      async rmdir(p) {
        await vfs.rm(p, { recursive: false });
      },
      stat,
      lstat: stat,
      async readlink(p) {
        // No symlink layer — every path is a regular file/dir, never a link.
        throw enoent(p);
      },
      async symlink() {
        throw makeError('EPERM: symlink unsupported (VFS has no symlink layer)', 'EPERM');
      },
      async chmod() {
        // VFS has no POSIX mode — nothing to mutate.
      },
    },
  };
}

/**
 * git's file mode: owner x → 755, else 644 (probe, git 2.43: `chmod 654 f; git add f` → 100644;
 * `chmod 744` → 100755). isomorphic-git's `normalizeMode` takes any x bit, so others' x is dropped.
 */
function gitPermissions(mode: number): number {
  return mode & 0o100 ? mode : mode & ~0o111;
}

function syncGitStat(s: FsStat, p: string): GitStat {
  if (s.mtime === undefined || s.size === undefined) {
    throw new Error(`filesystem stat lacks size or mtime: ${p}`);
  }
  const link = s.isSymbolicLink === true;
  const isDir = !link && s.isDirectory;
  const perm = s.mode ?? (isDir ? 0o755 : 0o644);
  const mode = link ? S_IFLNK | perm : isDir ? S_IFDIR | perm : S_IFREG | gitPermissions(perm);
  const mtime = s.mtime;
  return {
    type: link ? 'symlink' : isDir ? 'dir' : 'file',
    mode,
    size: s.size,
    ino: mtimeToIno(mtime),
    mtimeMs: mtime,
    ctimeMs: s.metadata?.ctime ?? mtime,
    uid: 0,
    gid: 0,
    dev: 0,
    isFile: () => !link && !isDir,
    isDirectory: () => isDir,
    isSymbolicLink: () => link,
  };
}

/** Run a sync call as the promise verb isomorphic-git awaits (a VfsError keeps its `code`). */
const later = <T>(call: () => T): Promise<T> => {
  try {
    return Promise.resolve(call());
  } catch (error) {
    return Promise.reject(error);
  }
};

const encoder = new TextEncoder();

/** Node `writeFile`'s `{ mode }` option, when given. */
function createMode(opts: unknown): number | undefined {
  if (typeof opts !== 'object' || opts === null || !('mode' in opts)) return undefined;
  return typeof opts.mode === 'number' ? opts.mode : undefined;
}

function fsSyncToGitFs(fs: FsSync): GitFs {
  return {
    promises: {
      readFile: (p, opts) =>
        later(() => {
          const bytes = new Uint8Array(fs.readFileBytesSync(p));
          const encoding = typeof opts === 'string' ? opts : opts?.encoding;
          return encoding === 'utf8' ? new TextDecoder().decode(bytes) : bytes;
        }),
      // Node `writeFile` mode: create only, umask applied (isomorphic-git writes 100755 as 0o777).
      writeFile: (p, data, opts) =>
        later(() => {
          const mode = createMode(opts);
          const bytes = typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
          fs.writeFileSync(p, bytes, mode === undefined ? undefined : mode & ~UMASK);
        }),
      unlink: (p) => later(() => fs.rmSync(p, {})),
      readdir: (p) => later(() => fs.readdirSync(p).map((d) => d.name)),
      mkdir: (p) => later(() => fs.mkdirSync(p, {})),
      rmdir: (p) => later(() => fs.rmSync(p, { recursive: false })),
      stat: (p) => later(() => syncGitStat(fs.statSync(p), p)),
      lstat: (p) => later(() => syncGitStat(fs.lstatSync(p), p)),
      readlink: (p) => later(() => fs.readlinkSync(p)),
      symlink: (target, p) => later(() => fs.symlinkSync(target, p)),
      chmod: (p, mode) => later(() => fs.chmodSync(p, mode)),
    },
  };
}

/**
 * git never descends a worktree link (probe, git 2.43: untracked `dlink -> d` → `?? dlink`, not
 * `dlink/f`); isomorphic-git's walker readdirs every entry, so a link inside `dir` answers
 * ENOTDIR (= leaf). `dir` itself and links above it are followed, as a process cwd is.
 */
export function worktreeLinksAsLeaves(fs: GitFs, dir: string): GitFs {
  const root = normalizePath(dir);
  const inside = root === '/' ? '/' : `${root}/`;
  const inner = fs.promises;
  // Verb-by-verb (never a spread): a prototype-carried GitFs stays valid.
  return {
    promises: {
      readFile: (p, opts) => inner.readFile(p, opts),
      writeFile: (p, data, opts) => inner.writeFile(p, data, opts),
      unlink: (p) => inner.unlink(p),
      async readdir(p) {
        const at = normalizePath(p);
        if (at !== root && at.startsWith(inside) && (await inner.lstat(p)).isSymbolicLink()) {
          throw makeError(`ENOTDIR: not a directory, scandir '${p}'`, 'ENOTDIR');
        }
        return inner.readdir(p);
      },
      mkdir: (p) => inner.mkdir(p),
      rmdir: (p) => inner.rmdir(p),
      stat: (p) => inner.stat(p),
      lstat: (p) => (normalizePath(p) === root ? inner.stat(p) : inner.lstat(p)),
      readlink: (p) => inner.readlink(p),
      symlink: (target, p) => inner.symlink(target, p),
      chmod: (p, mode) => inner.chmod(p, mode),
    },
  };
}
