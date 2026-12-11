import { TARBALL_CACHE_ROOT } from '@riftydev/npm-client';
import {
  DEP_SNAPSHOT_TAR_BLOCK as BLOCK,
  type DepSnapshotTarEntry,
  depSnapshotTarChecksum as checksum,
  failDepSnapshotTar as fail,
  readDepSnapshotManifest,
  readDepSnapshotTar,
  validateDepSnapshotEntries as validateEntries,
} from '@riftydev/npm-client/internal';
import { base64ToBytes, bytesToBase64 } from './base64.ts';
import type { DepSnapshot } from './dep-snapshot.ts';
import type {
  WorkspaceArchive,
  WorkspaceArchiveFile,
  WorkspaceArchiveLink,
} from './workspace-archive.ts';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type TarEntry = Omit<DepSnapshotTarEntry, 'mtimeMs'>;

const DEFAULT_FILE_MODE = 0o644;
const DEFAULT_DIR_MODE = 0o755;

function archiveFromEntries(
  entries: readonly DepSnapshotTarEntry[],
  prefix: string,
  root: string,
): WorkspaceArchive {
  const files: WorkspaceArchiveFile[] = [];
  const directories: string[] = [];
  const links: WorkspaceArchiveLink[] = [];
  const modes: Record<string, number> = Object.create(null);
  for (const entry of entries) {
    if (entry.path === prefix && entry.mode !== DEFAULT_DIR_MODE) modes[''] = entry.mode;
    if (!entry.path.startsWith(`${prefix}/`)) continue;
    const path = entry.path.slice(prefix.length + 1);
    if (entry.link !== undefined) {
      links.push({ path, target: entry.link });
      continue;
    }
    if (entry.mode !== (entry.directory ? DEFAULT_DIR_MODE : DEFAULT_FILE_MODE))
      modes[path] = entry.mode;
    if (entry.directory) directories.push(path);
    else files.push({ path, encoding: 'base64', content: bytesToBase64(entry.bytes) });
  }
  const v2 = links.length > 0 || Object.keys(modes).length > 0;
  return { version: v2 ? 2 : 1, root, files, directories, ...(v2 ? { links, modes } : {}) };
}

/** Container preflight; the snapshot owner then validates metadata and replay trust. */
export function decodeDepSnapshotTar(bytes: Uint8Array): unknown {
  const entries = readDepSnapshotTar(bytes);
  const fileText = (path: string): string => {
    const entry = entries.find((candidate) => candidate.path === path);
    if (!entry) fail(`missing "${path}"`);
    return dec.decode(entry.bytes);
  };
  const manifest = readDepSnapshotManifest(entries);
  return {
    ...manifest,
    version: manifest.version === 5 ? 5 : 3,
    packageJsonText: fileText('payload/package.json'),
    lockfile: fileText('payload/package-lock.json'),
    nodeModules: archiveFromEntries(entries, 'payload/node_modules', '/workspace/node_modules'),
    tarballCache: archiveFromEntries(entries, 'rifty/replay-cache', TARBALL_CACHE_ROOT),
  };
}

type TarType = '0' | '2' | '5' | 'x';

function headerFor(
  path: string,
  type: TarType,
  size: number,
  mode: number,
  linkname = '',
): Uint8Array {
  const header = new Uint8Array(BLOCK);
  const octal = (offset: number, width: number, value: number): void => {
    const text = value.toString(8).padStart(width - 1, '0');
    if (text.length >= width) fail('entry exceeds tar numeric field');
    header.set(enc.encode(text), offset);
  };
  header.set(enc.encode(path), 0);
  octal(100, 8, mode);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, 0);
  header[156] = type.charCodeAt(0);
  header.set(enc.encode(linkname), 157);
  header.set(enc.encode('ustar\0' + '00'), 257);
  header.set(enc.encode(`${checksum(header).toString(8).padStart(6, '0')}\0 `), 148);
  return header;
}

function paxRecord(key: string, value: string): string {
  const record = ` ${key}=${value}\n`;
  const recordBytes = enc.encode(record).length;
  let length = recordBytes + 1;
  while (String(length).length + recordBytes !== length)
    length = String(length).length + recordBytes;
  return `${length}${record}`;
}

/** Ustar `name`/`linkname` hold ≤100 printable ASCII bytes; anything else rides in PAX. */
const needsPax = (text: string): boolean =>
  enc.encode(text).length > 100 || /[^\x20-\x7e]/.test(text);

/** POSIX PAX, sorted by code unit; no host timestamps, owners or locale ordering. */
export function encodeDepSnapshotTar(snapshot: DepSnapshot): Uint8Array {
  const entries: TarEntry[] = [];
  const add = (
    path: string,
    bytes = new Uint8Array(),
    directory = false,
    mode = directory ? DEFAULT_DIR_MODE : DEFAULT_FILE_MODE,
    link?: string,
  ): void => {
    entries.push({ path, bytes, directory, mode, ...(link === undefined ? {} : { link }) });
  };
  // An archive's root mode (key `''`) is its root entry's own mode, never an entry of its own.
  const rootMode = (archive: WorkspaceArchive) =>
    Object.hasOwn(archive.modes ?? {}, '') ? archive.modes?.[''] : undefined;
  add('payload', undefined, true);
  add('payload/node_modules', undefined, true, rootMode(snapshot.nodeModules));
  add('rifty', undefined, true);
  if (snapshot.version === 3)
    add('rifty/replay-cache', undefined, true, rootMode(snapshot.tarballCache));
  add('payload/package.json', enc.encode(snapshot.packageJsonText));
  add('payload/package-lock.json', enc.encode(snapshot.lockfile));
  add(
    'rifty/manifest.json',
    enc.encode(
      JSON.stringify({
        version: snapshot.version === 5 ? 5 : 4,
        ...(snapshot.version === 5 ? { profile: snapshot.profile } : {}),
        templateId: snapshot.templateId,
        packages: snapshot.packages,
        deps: Object.fromEntries(
          Object.entries(snapshot.deps).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        ),
        installArtifactIdentity: snapshot.installArtifactIdentity,
      }),
    ),
  );
  for (const [archive, prefix] of [
    [snapshot.nodeModules, 'payload/node_modules'],
    [snapshot.tarballCache, 'rifty/replay-cache'],
  ] as const) {
    if (snapshot.version === 5 && prefix === 'rifty/replay-cache') {
      if (archive.files.length || (archive.directories?.length ?? 0))
        fail('frozen snapshot contains replay cache entries');
      continue;
    }
    const modes = archive.modes ?? {};
    const modeOf = (path: string) => (Object.hasOwn(modes, path) ? modes[path] : undefined);
    const directories = new Set(archive.directories ?? []);
    const filePaths = new Set(archive.files.map((file) => file.path));
    for (const path of Object.keys(modes))
      if (path !== '' && !filePaths.has(path)) directories.add(path);
    for (const path of directories) add(`${prefix}/${path}`, undefined, true, modeOf(path));
    for (const file of archive.files) {
      if (file.encoding !== 'base64') fail('invalid archive file encoding');
      add(`${prefix}/${file.path}`, base64ToBytes(file.content), false, modeOf(file.path));
    }
    for (const link of archive.links ?? [])
      add(`${prefix}/${link.path}`, undefined, false, 0o777, link.target);
  }
  validateEntries(entries);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const blocks: Uint8Array[] = [];
  const append = (
    path: string,
    type: TarType,
    content: Uint8Array,
    mode = DEFAULT_FILE_MODE,
    linkname = '',
  ): void => {
    blocks.push(headerFor(path, type, content.length, mode, linkname), content);
    const padding = (BLOCK - (content.length % BLOCK)) % BLOCK;
    if (padding) blocks.push(new Uint8Array(padding));
  };
  for (const [index, entry] of entries.entries()) {
    const path = entry.directory ? `${entry.path}/` : entry.path;
    const link = entry.link ?? '';
    const paxLink = needsPax(link);
    const pax =
      (needsPax(path) ? paxRecord('path', path) : '') +
      (paxLink ? paxRecord('linkpath', link) : '');
    if (pax !== '') append(`PaxHeaders/${index}`, 'x', enc.encode(pax));
    const type = entry.link !== undefined ? '2' : entry.directory ? '5' : '0';
    append(
      needsPax(path) ? `PaxEntry/${index}` : path,
      type,
      entry.bytes,
      entry.mode,
      paxLink ? '' : link,
    );
  }
  blocks.push(new Uint8Array(BLOCK * 2));
  const result = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
  let offset = 0;
  for (const block of blocks) {
    result.set(block, offset);
    offset += block.length;
  }
  return result;
}
