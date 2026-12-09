/** Session-local identity and creation/change clocks owned by a VFS entry. */
export interface StatMetadata {
  readonly ino: number;
  readonly birthtime: number;
  ctime: number;
}

let nextInode = 1;
export function createStatMetadata(now = Date.now()): StatMetadata {
  return { ino: nextInode++, birthtime: now, ctime: now };
}

/** Linux create modes under the default umask 0o022; a link is always 0o777. */
export const DEFAULT_FILE_MODE = 0o644;
export const DEFAULT_DIR_MODE = 0o755;
export const LINK_MODE = 0o777;
/** Permission bits a node keeps (`chmod` masks to these, as Linux). */
export const PERMISSION_BITS = 0o7777;
/** Links one walk follows before ELOOP (Linux MAXSYMLINKS). */
export const LINK_HOPS = 40;

export interface FsStat {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  /** `lstat` of a link; absent = false. */
  readonly isSymbolicLink?: boolean;
  /** Permission bits (no type bits); absent from a provider that keeps none. */
  readonly mode?: number;
  readonly size?: number;
  readonly mtime?: number;
  readonly atime?: number;
  readonly metadata?: StatMetadata;
  readonly nlink?: number;
}
