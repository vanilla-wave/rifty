/**
 * Guest path → VFS path for the `path_*` syscalls (ADR-0596 links), cap-std's walk: component by
 * component from the base fd's directory, links before the final name followed (the final one only
 * on `follow`), `..` taken physically after them — never collapsed lexically first. The walk never
 * leaves the base directory: `..` above it, an absolute guest path or an absolute link target is
 * `E_NOTCAPABLE` (Node 24 uvwasi on Linux, probed: 76 for each; wasmtime/cap-std answers `EPERM`).
 */
import { type FsStat, syncMirror } from '@riftydev/vfs';
import {
  E_LOOP,
  E_NOENT,
  E_NOTCAPABLE,
  E_NOTDIR,
  type WasiCtx,
  dec,
  dirBase,
  errToWasiErrno,
} from './shared.ts';

export type Resolved =
  | {
      readonly ok: true;
      /** Link-free, except the final name when it is a link not followed. */
      readonly path: string;
      /** The final name is a link (followed into `path` when `follow`). */
      readonly link: boolean;
    }
  | { readonly ok: false; readonly rc: number };

const refused = (rc: number): Resolved => ({ ok: false, rc });

/** Links one walk follows (Linux MAXSYMLINKS), then `E_LOOP`. */
const LINK_HOPS = 40;

const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);
const parent = (dir: string): string => dir.slice(0, dir.lastIndexOf('/')) || '/';

export function resolveAt(
  ctx: WasiCtx,
  fd: number,
  ptr: number,
  len: number,
  follow: boolean,
): Resolved {
  const base = dirBase(ctx, fd);
  if (!base.ok) return base;
  const rel = dec.decode(ctx.bytes().subarray(ptr, ptr + len));
  if (rel.startsWith('/')) return refused(E_NOTCAPABLE);
  const fs = syncMirror();
  try {
    const root = fs.realpathSync(base.path);
    const pending = rel.split('/').reverse();
    let current = root;
    let link = false;
    let hops = 0;
    while (pending.length > 0) {
      const name = pending.pop() as string;
      if (name === '' || name === '.') continue;
      if (name === '..') {
        if (current === root) return refused(E_NOTCAPABLE);
        current = parent(current);
        continue;
      }
      const last = pending.every((s) => s === '' || s === '.');
      const next = join(current, name);
      const stat = lstatOrNull(next);
      if (stat === null) return last ? { ok: true, path: next, link } : refused(E_NOENT);
      if (stat.isSymbolicLink === true && (!last || follow)) {
        if (++hops > LINK_HOPS) return refused(E_LOOP);
        const target = fs.readlinkSync(next);
        if (target.startsWith('/')) return refused(E_NOTCAPABLE);
        if (last) link = true;
        pending.push(...target.split('/').reverse());
        continue;
      }
      if (last) return { ok: true, path: next, link: link || stat.isSymbolicLink === true };
      if (!stat.isDirectory) return refused(E_NOTDIR);
      current = next;
    }
    return { ok: true, path: current, link };
  } catch (err) {
    return refused(errToWasiErrno(err));
  }
}

function lstatOrNull(path: string): FsStat | null {
  try {
    return syncMirror().lstatSync(path);
  } catch (err) {
    if (errToWasiErrno(err) === E_NOENT) return null;
    throw err;
  }
}
