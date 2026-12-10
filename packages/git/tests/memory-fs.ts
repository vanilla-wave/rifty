/**
 * A real Memory VFS for git tests: the async view seeds and reads, git binds its sync twin over the
 * same backend (the adapter takes an FsSync: links + modes, ADR-0596).
 */
import type { FsSync, MemoryVfs } from '@riftydev/vfs';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { type GitFs, vfsToGitFs } from '../src/fs-adapter.ts';

const twins = new WeakMap<MemoryVfs, FsSync>();

export function memoryVfs(): MemoryVfs {
  const { vfs, fsSync } = createMemoryFs();
  twins.set(vfs, fsSync);
  return vfs;
}

/** The sync store under `vfs` (fault tests spy on its verbs). */
export function syncOf(vfs: MemoryVfs): FsSync {
  const fs = twins.get(vfs);
  if (fs === undefined) throw new Error('not a memoryVfs()');
  return fs;
}

export function gitFsOf(vfs: MemoryVfs): GitFs {
  return vfsToGitFs(syncOf(vfs));
}
