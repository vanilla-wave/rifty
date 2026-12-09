import { VfsError, linkAt } from './errors.ts';
import type { IndexEntry } from './opfs-preload.ts';
import type { ReplicaImage } from './opfs-replica-types.ts';
import { dirnameNormalized } from './path.ts';
import {
  DEFAULT_DIR_MODE,
  DEFAULT_FILE_MODE,
  LINK_MODE,
  PERMISSION_BITS,
  createStatMetadata,
} from './stat-metadata.ts';

const encoder = new TextEncoder();

export const dirEntry = (mode = DEFAULT_DIR_MODE): IndexEntry => ({
  kind: 'dir',
  size: 0,
  mode: mode & PERMISSION_BITS,
  children: new Set(),
  metadata: createStatMetadata(),
});

export const linkEntry = (target: string): IndexEntry => ({
  kind: 'link',
  size: encoder.encode(target).byteLength,
  mode: LINK_MODE,
  target,
  metadata: createStatMetadata(),
});

/** The index entry a stored replica image is. */
export function imageEntry(image: ReplicaImage): IndexEntry {
  if (image.kind === 'dir') return dirEntry(image.mode);
  if (image.kind === 'link') return linkEntry(image.target);
  return {
    kind: 'file',
    size: image.bytes.length,
    mode: image.mode,
    metadata: createStatMetadata(0),
  };
}

/** The replica image of an index entry (`bytes` read only for a file). */
export function entryImage(
  path: string,
  entry: IndexEntry,
  times: { readonly atime: number; readonly mtime: number },
  bytes: () => Uint8Array<ArrayBuffer>,
): ReplicaImage {
  if (entry.kind === 'link')
    return { kind: 'link', path, ...times, target: entry.target as string };
  if (entry.kind === 'dir') return { kind: 'dir', path, ...times, mode: entry.mode };
  return { kind: 'file', path, ...times, mode: entry.mode, bytes: bytes() };
}

/**
 * A miss's walk up (Node parity; mirrors `MemoryBackend.resolveStrict`): the nearest existing
 * ancestor a file is `ENOTDIR` naming `reportPath`, a link `ELINK`; a missing chain stays a miss.
 */
export function assertMissWalk(
  index: ReadonlyMap<string, IndexEntry>,
  normalized: string,
  reportPath: string,
): void {
  let p = normalized;
  while (p !== '/') {
    p = dirnameNormalized(p);
    const e = index.get(p);
    if (e) {
      if (e.kind === 'link') throw linkAt(p);
      if (e.kind !== 'dir') throw new VfsError('ENOTDIR', reportPath);
      return;
    }
  }
}

/** The entry a following call acts on: a final link is `ELINK`. */
export function followed(
  entry: IndexEntry | undefined,
  normalized: string,
): IndexEntry | undefined {
  if (entry?.kind === 'link') throw linkAt(normalized);
  return entry;
}

export { DEFAULT_FILE_MODE };
