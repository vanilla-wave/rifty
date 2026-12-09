/**
 * Guest path → VFS path for the `path_*` syscalls (ADR-0596 links), as Node 24's `node:wasi`
 * (uvwasi) has it — the oracle, `path-uvwasi.test.ts` runs both. The path is collapsed lexically
 * (`..` included) and must stay inside the base fd's directory; an absolute guest path, a `..`
 * above the base, and — with SYMLINK_FOLLOW — a final link whose target is absolute or leaves the
 * base (also collapsed lexically, at most {@link FOLLOW_HOPS}) are `E_NOTCAPABLE`. Everything
 * else (links before the final name; a final link not followed here, which open(2) follows) is
 * walked by the realm's VFS as the kernel walks it under uvwasi: physically, unchecked. Not a
 * sandbox, as Node documents for `node:wasi`: a guest reaches only its realm's namespace.
 */
import { syncMirror } from '@riftydev/vfs';
import {
  E_LOOP,
  E_NOENT,
  E_NOTCAPABLE,
  type WasiCtx,
  dec,
  dirBase,
  errToWasiErrno,
} from './shared.ts';

export type Resolved =
  | {
      readonly ok: true;
      readonly path: string;
      /** The final name is a link left unfollowed (no SYMLINK_FOLLOW). */
      readonly link: boolean;
    }
  | { readonly ok: false; readonly rc: number };

const refused = (rc: number): Resolved => ({ ok: false, rc });

/** uvwasi follows 31 final links itself, the 32nd is `E_LOOP` (probed, Node 24.16.0). */
const FOLLOW_HOPS = 31;

/** `rel` collapsed lexically under `base`, or `null` when a `..` climbs above it. */
function under(base: string, rel: string): string | null {
  const names: string[] = [];
  for (const segment of rel.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment !== '..') names.push(segment);
    else if (names.pop() === undefined) return null;
  }
  if (names.length === 0) return base;
  return base === '/' ? `/${names.join('/')}` : `${base}/${names.join('/')}`;
}

const isLink = (path: string): boolean => {
  try {
    return syncMirror().lstatSync(path).isSymbolicLink === true;
  } catch (err) {
    if (errToWasiErrno(err) === E_NOENT) return false;
    throw err;
  }
};

export function resolveAt(
  ctx: WasiCtx,
  fd: number,
  ptr: number,
  len: number,
  follow: boolean,
): Resolved {
  const base = dirBase(ctx, fd);
  if (!base.ok) return base;
  const raw = dec.decode(ctx.bytes().subarray(ptr, ptr + len));
  if (raw.startsWith('/')) return refused(E_NOTCAPABLE);
  let rel = raw;
  try {
    if (under(base.path, rel) === null) return refused(E_NOTCAPABLE);
    for (let hops = 0; ; hops++) {
      const path = under(base.path, rel) as string;
      if (!isLink(path)) return { ok: true, path, link: false };
      if (!follow) return { ok: true, path, link: true };
      if (hops >= FOLLOW_HOPS) return refused(E_LOOP);
      const target = syncMirror().readlinkSync(path);
      if (target.startsWith('/')) return refused(E_NOTCAPABLE);
      const dir = rel.split('/').filter((s) => s !== '' && s !== '.');
      dir.pop();
      rel = [...dir, target].join('/');
      if (under(base.path, rel) === null) return refused(E_NOTCAPABLE);
    }
  } catch (err) {
    return refused(errToWasiErrno(err));
  }
}
