/**
 * The link view's own calls that `node:fs` does not reach (it has its own walk for `mkdir -p` and
 * `cp`): the async view, the sync-RPC `fs.mkdir`/`fs.cp`, Workbench mounts. Answers: Linux (Node 24
 * `fs.mkdirSync`, GNU `cp -R`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VfsError } from './errors.ts';
import {
  asyncVfs,
  createMemoryFs,
  resetSyncMirror,
  setSyncMirror,
  syncMirror,
} from './sync-mirror.ts';

const text = (s: string) => new TextEncoder().encode(s);
const code = (call: () => unknown): string | undefined => {
  try {
    call();
    return undefined;
  } catch (error) {
    return error instanceof VfsError ? error.code : String(error);
  }
};

describe('LinkResolvingFsSync / LinkResolvingVfs', () => {
  beforeEach(() => {
    const { vfs, fsSync } = createMemoryFs();
    setSyncMirror(fsSync, { async: vfs });
    const fs = syncMirror();
    fs.mkdirSync('/p/real', { recursive: true });
    fs.symlinkSync('ghost', '/p/dang');
    fs.symlinkSync('nowhere/x', '/p/deep');
  });
  afterEach(() => resetSyncMirror());

  it('mkdir -p through a dangling link is ENOENT; its target is never made', async () => {
    const fs = syncMirror();
    expect(code(() => fs.mkdirSync('/p/dang/x/y', { recursive: true }))).toBe('ENOENT');
    expect(code(() => fs.mkdirSync('/p/dang', { recursive: true }))).toBe('ENOENT');
    expect(code(() => fs.mkdirSync('/p/deep/x', { recursive: true }))).toBe('ENOENT');
    await expect(asyncVfs()?.mkdir('/p/dang/z', { recursive: true })).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(fs.existsSync('/p/ghost')).toBe(false);
    expect(fs.existsSync('/p/nowhere')).toBe(false);
  });

  it('cp -R into a tree holding a link writes through it, as a copy onto a link does', () => {
    const fs = syncMirror();
    fs.mkdirSync('/p/src/sub', { recursive: true });
    fs.writeFileSync('/p/src/f', text('NEW'));
    fs.writeFileSync('/p/src/sub/g', text('G'));
    fs.mkdirSync('/p/dst', { recursive: true });
    fs.writeFileSync('/p/real/t', text('OLD'));
    fs.symlinkSync('/p/real/t', '/p/dst/f');
    fs.symlinkSync('/p/real', '/p/dst/sub');
    fs.cpSync('/p/src', '/p/dst', { recursive: true });
    expect(fs.lstatSync('/p/dst/f').isSymbolicLink).toBe(true);
    expect(new TextDecoder().decode(fs.readFileBytesSync('/p/real/t'))).toBe('NEW');
    expect(new TextDecoder().decode(fs.readFileBytesSync('/p/real/g'))).toBe('G');
  });
});
