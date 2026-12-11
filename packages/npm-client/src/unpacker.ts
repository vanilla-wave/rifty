/**
 * gzip + tar extractor. We don't bring in pako/tar-stream — the input shape is
 * narrow (npm tarballs are well-behaved) and a minimal extractor is ~150 lines.
 *
 * Uses the host's `DecompressionStream('gzip')` when available (browser, Node 18+).
 *
 * Type-flags handled:
 *   - `'0'` / NUL — regular file.
 *   - `'5'` — directory (skipped at extract time).
 *   - `'1'` / `'2'` — hard / symbolic link. A package tarball drops them, as npm does (pacote
 *     21.5.2 `lib/fetcher.js` tar filter: `/Link$/` → false); a rifty container
 *     ({@link parseTarEntries}) carries none and refuses one (`npm-client.tar.link`).
 *   - `'L'` — GNU long-name marker: the body of this entry is the long filename
 *     (NUL-terminated) for the NEXT entry. Required for npm tarballs with paths
 *     longer than the 100-byte `name` field.
 *   - `'K'` — GNU long-linkname marker: only a link uses it; skipped.
 *
 * Anything else maps to `'other'` and is filtered out of the file map.
 */
import { NotImplementedError } from '@riftydev/io';

interface TarEntry {
  name: string;
  type: 'file' | 'dir' | 'link' | 'other';
  data: Uint8Array;
  mode: number;
}

/** A package's files, plus each mode npm would leave that differs from a fresh file's 0o644. */
export interface PackageTree {
  readonly files: Record<string, Uint8Array>;
  readonly modes: Record<string, number>;
}

/**
 * npm's file mode: pacote 21.5.2 `#entryMode` `((mode | fmode 0o666) & ~umask 0) | 0o600`, created
 * by node-tar under the process umask 0o022, setuid/setgid/sticky dropped (npm 11, Node 24.16.0:
 * 4755 → 755). Its `| 0o111` for a package bin is bin-links' `fixBin` here (linker).
 */
function npmFileMode(tarMode: number): number {
  return (tarMode | 0o666) & 0o777 & ~0o022;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'function') {
    const stream = new Blob([bytes as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('No gzip support in this environment (need DecompressionStream)');
}

/**
 * Decode one 512-byte tar header: full member name (ustar `prefix` applied,
 * trailing `/` stripped), raw typeflag char, data size. Shared by the buffered
 * parser below and the eddy streaming reader (`eddy-bundle-stream.ts`).
 */
export function parseTarHeader(header: Uint8Array): {
  name: string;
  typeflag: string;
  size: number;
  mode: number;
} {
  const dec = new TextDecoder('utf-8');
  const headerName = readString(header, 0, 100, dec).replace(/\/$/, '');
  const typeflag = String.fromCharCode(header[156] ?? 0);
  const size = parseOctal(header, 124, 12);
  const mode = parseOctal(header, 100, 8);
  let prefix = readString(header, 345, 155, dec);
  if (prefix) prefix = `${prefix}/`;
  return { name: `${prefix}${headerName}`, typeflag, size, mode };
}

function parseTar(bytes: Uint8Array): TarEntry[] {
  const dec = new TextDecoder('utf-8');
  const out: TarEntry[] = [];
  let offset = 0;
  // Pending GNU long-name override applied to the next normal entry.
  let pendingLongName: string | null = null;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    // End of archive: zero block.
    if (header.every((b) => b === 0)) break;
    const { name: parsedName, typeflag: typeFlag, size, mode } = parseTarHeader(header);
    const dataStart = offset + 512;
    const data = bytes.subarray(dataStart, dataStart + size);
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;

    if (typeFlag === 'L') {
      // GNU long path: body is the NUL-terminated long name for the next entry.
      pendingLongName = dec.decode(data).replace(/\0+$/, '');
      offset = nextOffset;
      continue;
    }
    if (typeFlag === 'K') {
      // GNU long linkname: belongs to a link entry, which no reader here keeps.
      offset = nextOffset;
      continue;
    }

    const fullName = pendingLongName ?? parsedName;
    pendingLongName = null;
    const type: TarEntry['type'] =
      typeFlag === '5'
        ? 'dir'
        : typeFlag === '0' || typeFlag === '\0'
          ? 'file'
          : isTarLink(typeFlag)
            ? 'link'
            : 'other';
    out.push({ name: fullName, type, data, mode });
    offset = nextOffset;
  }
  return out;
}

/** Hard (`'1'`) or symbolic (`'2'`) link typeflag. */
export function isTarLink(typeflag: string): boolean {
  return typeflag === '1' || typeflag === '2';
}

/** A link member in a rifty-written container (none carries one). */
export function tarLinkRefused(name: string): NotImplementedError {
  return new NotImplementedError('npm-client.tar.link', `link member in a rifty tar: ${name}`);
}

function readString(buf: Uint8Array, off: number, len: number, dec: TextDecoder): string {
  const slice = buf.subarray(off, off + len);
  let end = 0;
  while (end < slice.length && slice[end] !== 0) end++;
  return dec.decode(slice.subarray(0, end));
}

function parseOctal(buf: Uint8Array, off: number, len: number): number {
  // npm tarballs use ASCII octal padded with spaces or zeros.
  let s = '';
  for (let i = 0; i < len; i++) {
    const c = buf[off + i];
    if (c === undefined || c === 0 || c === 0x20) break;
    s += String.fromCharCode(c);
  }
  return s ? Number.parseInt(s, 8) : 0;
}

/**
 * Parse a plain (uncompressed) tar into its regular-file entries, names
 * verbatim (no `package/` strip). Shared by {@link extractTarGz} (after
 * gunzip) and the EddyBundleV1 codec, whose outer container is a store tar of
 * a manifest + lockfile + already-gzipped tarballs.
 */
export function parseTarEntries(tar: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const entries = parseTar(tar);
  const link = entries.find((e) => e.type === 'link');
  if (link) throw tarLinkRefused(link.name);
  return entries.filter((e) => e.type === 'file').map((e) => ({ name: e.name, data: e.data }));
}

/**
 * Extract a `.tgz` payload into a flat map of paths → bytes.
 *
 * npm strips one path component, regardless of its name (including DefinitelyTyped roots).
 */
export async function extractTarGz(tgz: Uint8Array): Promise<Record<string, Uint8Array>> {
  return (await extractPackageTarGz(tgz)).files;
}

/** A materialized (not unpacked) package: its files at a fresh file's mode. */
export function syntheticTree(
  files: ReadonlyArray<{ path: string; content: string }>,
): PackageTree {
  const encoder = new TextEncoder();
  return {
    files: Object.fromEntries(files.map((f) => [f.path, encoder.encode(f.content)])),
    modes: {},
  };
}

/** {@link extractTarGz} plus the modes npm leaves (ADR-0596). */
export async function extractPackageTarGz(tgz: Uint8Array): Promise<PackageTree> {
  const tar = await gunzip(tgz);
  const out: Record<string, Uint8Array> = Object.create(null);
  const modes: Record<string, number> = Object.create(null);
  for (const e of parseTar(tar)) {
    // Links dropped as npm does (file doc); dirs come from their files' paths.
    if (e.type !== 'file') continue;
    // Validate the outer component too: stripping must not admit an escaping raw member.
    if (e.name.startsWith('/') || e.name.split('/')[0] === '..')
      throw invalidPackageTarPath(e.name);
    const slash = e.name.indexOf('/');
    if (slash < 0) continue;
    const stripped = e.name.slice(slash + 1);
    const path = normalizePackageEntryPath(stripped);
    if (path === null) continue;
    out[path] = e.data;
    const mode = npmFileMode(e.mode);
    if (mode !== 0o644) modes[path] = mode;
    else delete modes[path];
  }
  return { files: out, modes };
}

/** Tar member names are POSIX paths. Canonicalise `.` but never let a member
 * escape the package directory; link-time normalisation would be too late. */
function normalizePackageEntryPath(path: string): string | null {
  if (path.startsWith('/')) throw invalidPackageTarPath(path);
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') throw invalidPackageTarPath(path);
    parts.push(part);
  }
  return parts.length === 0 ? null : parts.join('/');
}

function invalidPackageTarPath(path: string): Error {
  return Object.assign(new Error(`Invalid package tar path escapes package root: ${path}`), {
    code: 'EINVALIDPACKAGETAR' as const,
    path,
  });
}
