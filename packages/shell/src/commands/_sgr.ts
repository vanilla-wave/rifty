/**
 * Zero-dependency SGR (Select Graphic Rendition) color helper for `ls`.
 *
 * Not picocolors: its browser build emits NO escape codes, so it is actively
 * wrong here. We need real ESC[..m bytes regardless of host.
 *
 * GNU's built-in classes keyed off kind and mode (Q-2026-06-06-402, ADR-0596): ln, di (and
 * its sticky / other-writable variants), su, sg, ex. No LS_COLORS, no extension classes. Codes
 * keep the unpadded `1;34` form (a known divergence from gls's `01;34`, ls-fixtures.test.ts).
 */

const ESC = String.fromCharCode(27);

/** Wrap `s` in an SGR sequence: ESC[`code`m … ESC[0m (the trailing reset is load-bearing). */
export function sgr(code: string, s: string): string {
  return `${ESC}[${code}m${s}${ESC}[0m`;
}

/** What `ls` colours an entry by: its own kind (a link is not followed) and permission bits. */
export interface ColorKind {
  readonly isDirectory: boolean;
  readonly isSymbolicLink?: boolean;
  readonly mode?: number;
}

/** GNU ls 9.4's built-in table (no LS_COLORS), probed: ln, di/tw/ow/st, su/sg/ex. */
function colorCode({ isDirectory, isSymbolicLink, mode = 0 }: ColorKind): string | null {
  if (isSymbolicLink) return '1;36';
  if (isDirectory) {
    const sticky = (mode & 0o1000) !== 0;
    const otherWritable = (mode & 0o002) !== 0;
    if (sticky && otherWritable) return '30;42';
    if (otherWritable) return '34;42';
    if (sticky) return '37;44';
    return '1;34';
  }
  if (mode & 0o4000) return '37;41';
  if (mode & 0o2000) return '30;43';
  if (mode & 0o111) return '1;32';
  return null;
}

/**
 * Color a directory-entry name for `ls`.
 * @param enabled false on the `--color=never` / non-TTY path — returns `name`
 *   verbatim so e.g. `ls --color=auto > f` writes no SGR into the redirected file.
 */
export function colorize(name: string, kind: ColorKind, enabled: boolean): string {
  if (!enabled) return name;
  const code = colorCode(kind);
  return code === null ? name : sgr(code, name);
}
