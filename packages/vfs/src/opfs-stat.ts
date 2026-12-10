import type { IndexEntry } from './opfs-preload.ts';
import type { FsStat } from './stat-metadata.ts';

export function opfsStat(
  entry: IndexEntry,
  path: string,
  index: ReadonlyMap<string, IndexEntry>,
  times: { readonly atime: number; readonly mtime: number },
): FsStat {
  const directory = entry.kind === 'dir';
  let nlink = 1;
  if (directory) {
    nlink = 2;
    if (entry.children !== undefined) {
      const prefix = path === '/' ? '/' : `${path}/`;
      for (const name of entry.children) {
        if (index.get(`${prefix}${name}`)?.kind === 'dir') nlink += 1;
      }
    }
  }
  return {
    isFile: !directory,
    isDirectory: directory,
    size: directory ? 0 : entry.size,
    ...times,
    metadata: { ...entry.metadata },
    nlink,
  };
}
