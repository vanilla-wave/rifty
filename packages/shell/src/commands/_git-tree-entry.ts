/** A tree entry as git holds it, for `git revert` to compare and restore by (ADR-0596). */
import type { makeGit } from '@riftydev/git';
import { NotImplementedError } from '@riftydev/io';

type Git = ReturnType<typeof makeGit>;
export interface TreeEntry {
  readonly bytes: Uint8Array;
  readonly mode: string;
}

/** `filepath` in the tree `treeOid` as git holds it — bytes and mode (a link: its target) — or null. */
export async function entryAt(
  g: Git,
  treeOid: string,
  filepath: string,
): Promise<TreeEntry | null> {
  const names = filepath.split('/');
  let oid = treeOid;
  for (let i = 0; i < names.length; i++) {
    const tree = await g.show(oid);
    if (tree.type !== 'tree') return null;
    const entry = tree.entries.find((e) => e.path === names[i]);
    if (entry === undefined) return null;
    if (i < names.length - 1) {
      oid = entry.oid;
      continue;
    }
    const blob = await g.show(entry.oid);
    if (blob.type !== 'blob') throw new NotImplementedError('git.revert.non-blob');
    return { bytes: blob.content, mode: entry.mode };
  }
  return null;
}

export const sameEntry = (a: TreeEntry | null, b: TreeEntry | null): boolean =>
  a === null || b === null ? a === b : a.mode === b.mode && bytesEqual(a.bytes, b.bytes);

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}
