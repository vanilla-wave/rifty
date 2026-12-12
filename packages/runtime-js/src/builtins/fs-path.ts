/**
 * Path kit shared by every `node:fs` surface (fs.ts, fs-streams.ts, fs-watch.ts):
 * one `PathLike` → string coercion and ONE cwd-anchored resolution. Extracted
 * from fs.ts (review 2026-07-05) after `createReadStream('data.txt')` skipped
 * cwd resolution and silently hit `/data.txt` — any fs entry point that does
 * its own path handling instead of importing this kit recreates that bug.
 */

import {
  type AskedPath,
  type LinkResolvingFsSync,
  askedPath,
  linkView,
} from '@riftydev/vfs/internal';
import { type PathLike, pathToString } from './fs-path-like.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { getProcessCwd } from './process.ts';

export { type PathLike, pathToString };

/**
 * What `p` asks for: vfs's one reading of a path (`askedPath`), relative names anchored at the
 * runtime's cwd (process.cwd(), default '/workspace'). No member reads the string itself.
 */
export function asked(p: PathLike): AskedPath {
  const raw = pathToString(p);
  // A member reads one path several times (`resolvePath`, `slashed`): read once (a cwd change
  // only matters to a relative one).
  const cwd = raw.startsWith('/') ? '/' : getProcessCwd();
  if (lastAsked?.raw === raw && lastAsked.cwd === cwd) return lastAsked.asked;
  const result = askedPath(raw, cwd);
  lastAsked = { raw, cwd, asked: result };
  return result;
}
let lastAsked: { raw: string; cwd: string; asked: AskedPath } | null = null;

/**
 * A `/` after the final name: Linux takes it as a directory — a link there followed (even by
 * `lstat`/`O_NOFOLLOW`), anything but a directory `ENOTDIR`, a create `EISDIR`.
 */
export function slashed(p: PathLike): boolean {
  return asked(p).slashed;
}

/** The realm's namespace: vfs's syscall operations (`create`, `unlink`, `rmdir`, `rename`, `lookup`). */
export const linked = (): LinkResolvingFsSync => linkView(syncMirror());

/** {@link resolvePath} for a member that follows its final name: a slashed one must be a directory (vfs `lookup`). */
export function followedPath(p: PathLike): string {
  const a = asked(p);
  // A plain name's lookup is the member's own call.
  if (a.slashed) linked().lookup(a, true);
  return a.entry;
}

/**
 * The final entry `p` names ({@link asked}'s `entry`): `.`, empty parts and a `..` at the root
 * gone, a `..` after a name kept — the kernel resolves it after the links before it (the VFS link
 * view does, ADR-0596) — and a final `.` kept (`x/.`). The syncMirror always sees absolute paths.
 */
export function resolvePath(p: PathLike): string {
  return asked(p).entry;
}
