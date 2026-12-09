/**
 * Symbolic links through the `path_*` syscalls (ADR-0596), on a real MemoryFsSync behind the
 * realm's link view (`setSyncMirror`). Expected answers probed on this machine (WSL Linux,
 * 2026-12-09): Node 24 `node:wasi` (uvwasi) calling the imports directly, and Python `os.open`
 * for open(2) flags. Where uvwasi and wasmtime differ the comment names the choice.
 */
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PathCtx, setupPathCtx } from './path-test-fixture.ts';
import {
  E_EXIST,
  E_INVAL,
  E_ISDIR,
  E_LOOP,
  E_NOENT,
  E_NOTCAPABLE,
  E_NOTDIR,
  E_PERM,
  E_SUCCESS,
  FILETYPE_DIRECTORY,
  FILETYPE_REGULAR_FILE,
  FILETYPE_SYMBOLIC_LINK,
  LOOKUPFLAGS_SYMLINK_FOLLOW as FOLLOW,
  OFLAGS_CREAT,
  OFLAGS_DIRECTORY,
  OFLAGS_EXCL,
} from './shared.ts';

const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);

let store: MemoryFsSync;

beforeEach(() => {
  store = new MemoryFsSync();
  store.loadFixture({
    '/work/target.txt': 'hello',
    '/work/d/f': 'F',
    '/work/d/sub/.keep': '',
    '/work/d/phys.txt': 'physical',
    '/work/phys.txt': 'lexical',
    '/outside.txt': 'out',
  });
  store.symlinkSync('target.txt', '/work/ln');
  store.symlinkSync('nope', '/work/dangling');
  store.symlinkSync('d', '/work/dl');
  store.symlinkSync('d/sub', '/work/deep');
  store.symlinkSync('../outside.txt', '/work/esc');
  store.symlinkSync('/outside.txt', '/work/abs-out');
  store.symlinkSync('/work/target.txt', '/work/abs-in');
  store.symlinkSync('loop-b', '/work/loop-a');
  store.symlinkSync('loop-a', '/work/loop-b');
  setSyncMirror(store);
});
afterEach(() => resetSyncMirror());

function filestat(
  t: PathCtx,
  path: string,
  flags: number,
): { rc: number; type?: number; size?: number; nlink?: number } {
  const len = t.writePath(100, path);
  const rc = t.ns.path_filestat_get(3, flags, 100, len, 1000);
  if (rc !== E_SUCCESS) return { rc };
  const view = new DataView(t.memory.buffer);
  return {
    rc,
    type: view.getUint8(1016),
    nlink: Number(view.getBigUint64(1024, true)),
    size: Number(view.getBigUint64(1032, true)),
  };
}

function open(t: PathCtx, path: string, lookup: number, oflags = 0): { rc: number; fd?: number } {
  const len = t.writePath(100, path);
  const rc = t.ns.path_open(3, lookup, 100, len, oflags, 0n, 0n, 0, 2000);
  return rc === E_SUCCESS ? { rc, fd: t.readU32(2000) } : { rc };
}

describe('path_filestat_get — lookupflags', () => {
  it('without SYMLINK_FOLLOW reports the link itself: filetype 7, size = target bytes', () => {
    const t = setupPathCtx();
    // uvwasi: `ln` nofollow → type 7; size = strlen("target.txt") (lstat).
    expect(filestat(t, 'ln', 0)).toEqual({
      rc: E_SUCCESS,
      type: FILETYPE_SYMBOLIC_LINK,
      nlink: 1,
      size: 10,
    });
    expect(filestat(t, 'dangling', 0)).toMatchObject({
      rc: E_SUCCESS,
      type: FILETYPE_SYMBOLIC_LINK,
    });
    expect(filestat(t, 'dl', 0)).toMatchObject({ rc: E_SUCCESS, type: FILETYPE_SYMBOLIC_LINK });
  });

  it('with SYMLINK_FOLLOW reports the target (size at offset 32, nlink at 24)', () => {
    const t = setupPathCtx();
    expect(filestat(t, 'ln', FOLLOW)).toEqual({
      rc: E_SUCCESS,
      type: FILETYPE_REGULAR_FILE,
      nlink: 1,
      size: 5,
    });
    expect(filestat(t, 'dl', FOLLOW)).toMatchObject({ rc: E_SUCCESS, type: FILETYPE_DIRECTORY });
    expect(filestat(t, 'dangling', FOLLOW).rc).toBe(E_NOENT);
  });

  it('follows a link before the final name whatever lookupflags says', () => {
    const t = setupPathCtx();
    expect(filestat(t, 'dl/f', 0)).toMatchObject({
      rc: E_SUCCESS,
      type: FILETYPE_REGULAR_FILE,
      size: 1,
    });
  });

  it('takes `..` after a link physically, never lexically', () => {
    const t = setupPathCtx();
    // deep -> d/sub: `deep/..` is /work/d (uvwasi: `deep/../phys.txt` resolves); lexically /work.
    expect(filestat(t, 'deep/../phys.txt', FOLLOW)).toMatchObject({ rc: E_SUCCESS, size: 8 });
    expect(filestat(t, 'd/../ln', 0)).toMatchObject({
      rc: E_SUCCESS,
      type: FILETYPE_SYMBOLIC_LINK,
    });
  });

  it('a link loop is E_LOOP', () => {
    const t = setupPathCtx();
    // uvwasi: loop-a follow → 32.
    expect(filestat(t, 'loop-a', FOLLOW).rc).toBe(E_LOOP);
    expect(filestat(t, 'loop-a', 0)).toMatchObject({ rc: E_SUCCESS, type: FILETYPE_SYMBOLIC_LINK });
  });
});

describe('preopen sandbox (E_NOTCAPABLE as Node uvwasi; wasmtime: EPERM)', () => {
  it('refuses `..` above the base directory, lexical or after a link', () => {
    const t = setupPathCtx();
    // uvwasi: `../outside.txt` → 76.
    expect(filestat(t, '../outside.txt', FOLLOW).rc).toBe(E_NOTCAPABLE);
    expect(open(t, '../outside.txt', FOLLOW).rc).toBe(E_NOTCAPABLE);
    expect(filestat(t, 'd/../../outside.txt', FOLLOW).rc).toBe(E_NOTCAPABLE);
  });

  it('a `..` that leaves only lexically stays inside when walked physically', () => {
    const t = setupPathCtx();
    // deep -> d/sub: deep/../.. is /work (cap-std's walk). uvwasi collapses it first → 76.
    expect(filestat(t, 'deep/../..', FOLLOW)).toMatchObject({
      rc: E_SUCCESS,
      type: FILETYPE_DIRECTORY,
    });
  });

  it('refuses a link leading out when followed; the link itself is still readable', () => {
    const t = setupPathCtx();
    // uvwasi: esc / abs-out follow → 76, nofollow → type 7.
    expect(filestat(t, 'esc', FOLLOW).rc).toBe(E_NOTCAPABLE);
    expect(open(t, 'esc', FOLLOW).rc).toBe(E_NOTCAPABLE);
    expect(filestat(t, 'abs-out', FOLLOW).rc).toBe(E_NOTCAPABLE);
    expect(filestat(t, 'esc', 0)).toMatchObject({ rc: E_SUCCESS, type: FILETYPE_SYMBOLIC_LINK });
  });

  it('refuses an absolute link target even one naming a path inside', () => {
    const t = setupPathCtx();
    // uvwasi: an absolute host-path target inside the preopen → 76; cap-std refuses every one.
    expect(filestat(t, 'abs-in', FOLLOW).rc).toBe(E_NOTCAPABLE);
  });

  it('refuses an absolute guest path', () => {
    const t = setupPathCtx();
    // uvwasi: `/pre/target.txt` → 76.
    expect(filestat(t, '/work/target.txt', FOLLOW).rc).toBe(E_NOTCAPABLE);
  });

  it('holds each directory fd to its own directory', () => {
    const t = setupPathCtx();
    const sub = open(t, 'd', FOLLOW, OFLAGS_DIRECTORY);
    expect(sub.rc).toBe(E_SUCCESS);
    // uvwasi: `../target.txt` from a sub-directory fd → 76.
    const len = t.writePath(100, '../target.txt');
    expect(t.ns.path_filestat_get(sub.fd as number, FOLLOW, 100, len, 1000)).toBe(E_NOTCAPABLE);
  });
});

describe('path_open — links', () => {
  it('with SYMLINK_FOLLOW opens the target; the fd holds the target path', () => {
    const t = setupPathCtx();
    const r = open(t, 'ln', FOLLOW);
    expect(r.rc).toBe(E_SUCCESS);
    const entry = t.fds.get(r.fd as number);
    expect(entry?.path).toBe('/work/target.txt');
    expect(text(entry?.data)).toBe('hello');
    const dir = open(t, 'dl', FOLLOW);
    expect(t.fds.get(dir.fd as number)).toMatchObject({ type: 'dir', path: '/work/d' });
  });

  it('without SYMLINK_FOLLOW a final link is E_LOOP (O_NOFOLLOW), E_NOTDIR with O_DIRECTORY', () => {
    const t = setupPathCtx();
    // Linux os.open(O_NOFOLLOW) → ELOOP, O_NOFOLLOW|O_DIRECTORY → ENOTDIR, a dangling link too.
    expect(open(t, 'ln', 0).rc).toBe(E_LOOP);
    expect(open(t, 'dangling', 0).rc).toBe(E_LOOP);
    expect(open(t, 'dl', 0, OFLAGS_DIRECTORY).rc).toBe(E_NOTDIR);
    expect(open(t, 'dl/f', 0).rc).toBe(E_SUCCESS);
  });

  it('O_CREAT|O_EXCL on an existing link is E_EXIST, a dangling one too', () => {
    const t = setupPathCtx();
    // Linux os.open(O_CREAT|O_EXCL) on ln/dangling → EEXIST; the target is not created.
    for (const lookup of [0, FOLLOW]) {
      expect(open(t, 'ln', lookup, OFLAGS_CREAT | OFLAGS_EXCL).rc).toBe(E_EXIST);
      expect(open(t, 'dangling', lookup, OFLAGS_CREAT | OFLAGS_EXCL).rc).toBe(E_EXIST);
    }
    expect(store.existsSync('/work/nope')).toBe(false);
  });

  it('O_CREAT through a dangling link creates its target', () => {
    const t = setupPathCtx();
    // Linux os.open('dang', O_CREAT) → ok and `nope` exists.
    const r = open(t, 'dangling', FOLLOW, OFLAGS_CREAT);
    expect(r.rc).toBe(E_SUCCESS);
    expect(t.fds.get(r.fd as number)?.path).toBe('/work/nope');
    expect(store.lstatSync('/work/nope').isFile).toBe(true);
    expect(store.readlinkSync('/work/dangling')).toBe('nope');
  });
});

describe('path_readlink', () => {
  function readlink(t: PathCtx, path: string, bufLen: number): { rc: number; text?: string } {
    const len = t.writePath(100, path);
    const rc = t.ns.path_readlink(3, 100, len, 3000, bufLen, 2900);
    if (rc !== E_SUCCESS) return { rc };
    const used = t.readU32(2900);
    return { rc, text: text(new Uint8Array(t.memory.buffer, 3000, used)) };
  }

  it('returns the target verbatim', () => {
    const t = setupPathCtx();
    expect(readlink(t, 'ln', 100)).toEqual({ rc: E_SUCCESS, text: 'target.txt' });
    expect(readlink(t, 'esc', 100)).toEqual({ rc: E_SUCCESS, text: '../outside.txt' });
    expect(readlink(t, 'dl/../dangling', 100)).toEqual({ rc: E_SUCCESS, text: 'nope' });
  });

  it('truncates to buf_len (readlink(2), wasmtime; Node uvwasi answers ENOBUFS)', () => {
    const t = setupPathCtx();
    expect(readlink(t, 'ln', 3)).toEqual({ rc: E_SUCCESS, text: 'tar' });
  });

  it('is E_INVAL on a non-link, E_NOENT on a missing name', () => {
    const t = setupPathCtx();
    // uvwasi: target.txt → 28, missing → 44.
    expect(readlink(t, 'target.txt', 100).rc).toBe(E_INVAL);
    expect(readlink(t, 'missing', 100).rc).toBe(E_NOENT);
  });
});

describe('path_symlink', () => {
  function symlink(t: PathCtx, target: string, path: string): number {
    const a = t.writePath(100, target);
    const b = t.writePath(200, path);
    return t.ns.path_symlink(100, a, 3, 200, b);
  }

  it('creates a link holding its target verbatim, dangling allowed', () => {
    const t = setupPathCtx();
    expect(symlink(t, '../f', 'd/sub/up')).toBe(E_SUCCESS);
    expect(store.readlinkSync('/work/d/sub/up')).toBe('../f');
    expect(filestat(t, 'd/sub/up', FOLLOW)).toMatchObject({ rc: E_SUCCESS, size: 1 });
    expect(symlink(t, 'not-yet', 'later')).toBe(E_SUCCESS);
    expect(store.lstatSync('/work/later').isSymbolicLink).toBe(true);
  });

  it('is E_EXIST on an existing name, a link included', () => {
    const t = setupPathCtx();
    // uvwasi: symlink onto `ln` → 20.
    expect(symlink(t, 'x', 'ln')).toBe(E_EXIST);
    expect(symlink(t, 'x', 'target.txt')).toBe(E_EXIST);
  });

  it('refuses an absolute target (EPERM: cap-std, uvwasi) and an empty one (symlink(2) ENOENT)', () => {
    const t = setupPathCtx();
    expect(symlink(t, '/work/target.txt', 'abs')).toBe(E_PERM);
    expect(symlink(t, '', 'empty')).toBe(E_NOENT);
    expect(store.existsSync('/work/abs')).toBe(false);
  });
});

describe('mutating calls never follow a final link', () => {
  it('path_unlink_file removes the link, not its target (a directory link too)', () => {
    const t = setupPathCtx();
    // uvwasi + Linux unlink(2): `dl` (→ d) removed, d stays.
    let len = t.writePath(100, 'dl');
    expect(t.ns.path_unlink_file(3, 100, len)).toBe(E_SUCCESS);
    expect(store.existsSync('/work/d/f')).toBe(true);
    len = t.writePath(100, 'ln');
    expect(t.ns.path_unlink_file(3, 100, len)).toBe(E_SUCCESS);
    expect(text(store.readFileBytesSync('/work/target.txt'))).toBe('hello');
    len = t.writePath(100, 'd');
    expect(t.ns.path_unlink_file(3, 100, len)).toBe(E_ISDIR);
  });

  it('path_remove_directory on a link to a directory is E_NOTDIR', () => {
    const t = setupPathCtx();
    // uvwasi + Linux rmdir(2) on `dl` → ENOTDIR.
    const len = t.writePath(100, 'dl');
    expect(t.ns.path_remove_directory(3, 100, len)).toBe(E_NOTDIR);
    expect(store.lstatSync('/work/dl').isSymbolicLink).toBe(true);
  });

  it('path_rename moves the link itself', () => {
    const t = setupPathCtx();
    const a = t.writePath(100, 'ln');
    const b = t.writePath(200, 'd/moved');
    expect(t.ns.path_rename(3, 100, a, 3, 200, b)).toBe(E_SUCCESS);
    expect(store.readlinkSync('/work/d/moved')).toBe('target.txt');
    expect(store.existsSync('/work/ln')).toBe(false);
    expect(text(store.readFileBytesSync('/work/target.txt'))).toBe('hello');
  });

  it('path_rename moves a directory whole', () => {
    const t = setupPathCtx();
    const a = t.writePath(100, 'd');
    const b = t.writePath(200, 'e');
    expect(t.ns.path_rename(3, 100, a, 3, 200, b)).toBe(E_SUCCESS);
    expect(text(store.readFileBytesSync('/work/e/f'))).toBe('F');
  });

  it('path_create_directory on a link is E_EXIST, a dangling one too', () => {
    const t = setupPathCtx();
    // Linux mkdir(2) on a link → EEXIST (probed).
    for (const name of ['ln', 'dangling']) {
      const len = t.writePath(100, name);
      expect(t.ns.path_create_directory(3, 100, len)).toBe(E_EXIST);
    }
  });
});
