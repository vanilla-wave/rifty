/**
 * One tree entry onto the worktree. A regular file over a regular file is written in place (its
 * x bit set by chmod when the entry's differs); a link entry, or a file where a link stands, is
 * unlinked first and created anew (a link is never written through): `120000` a link holding the
 * blob as target, `100755` 0o777 & ~umask, `100644` 0o666 & ~umask.
 */
import { NotImplementedError } from '@riftydev/io';
import { absentOnProbe } from './exact-read-failures.ts';
import type { GitFs } from './fs-adapter.ts';

/** A blob in a tree or the index, with its git mode. */
export interface BlobRef {
  filepath: string;
  oid: string;
  mode: number;
}

const decoder = new TextDecoder();

export async function writeWorktreeEntry(
  fs: GitFs['promises'],
  path: string,
  mode: number,
  blob: Uint8Array,
): Promise<void> {
  if (mode !== 0o120000 && mode !== 0o100755 && mode !== 0o100644) {
    throw new NotImplementedError('git.worktree.mode', `${mode.toString(8)} ${path}`);
  }
  const existing = await fs.lstat(path).catch(absentOnProbe);
  const link = existing !== false && existing.isSymbolicLink();
  if (mode === 0o120000) {
    if (existing !== false && !existing.isDirectory()) await fs.unlink(path);
    await fs.symlink(decoder.decode(blob), path);
    return;
  }
  const exec = mode === 0o100755;
  if (link) await fs.unlink(path);
  if (existing === false || link) {
    await fs.writeFile(path, blob, { mode: exec ? 0o777 : 0o666 });
    return;
  }
  await fs.writeFile(path, blob);
  // Default umask 0o022 (adapter's create modes).
  if (Boolean(existing.mode & 0o100) !== exec) await fs.chmod(path, exec ? 0o755 : 0o644);
}
