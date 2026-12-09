import { NotImplementedError } from '@riftydev/io';
import { VfsError, basename } from '@riftydev/vfs';
import type { OwnerVfsSnapshotEntry } from '../glue/owner-vfs-protocol.ts';
import { lstatOrNull } from '../glue/vfs-entries.ts';
import type { ProjectVfsDirectoryEntry } from '../workbench/project-vfs-protocol.ts';
import type { OwnerVfsAuthority } from './owner-vfs-authority.ts';

type AtomicFileEntry = Extract<OwnerVfsSnapshotEntry, { readonly kind: 'file' }>;

function requiredVersion(authority: OwnerVfsAuthority, path: string): string {
  const version = authority.versionOf(path);
  if (version === null) throw new Error(`owner VFS version missing for ${path}`);
  return version;
}

/**
 * The entry itself (`lstat`). Reading through a link (it, or one on the way) is a named gap: its
 * target may be a guest path this owner-rooted read cannot place (ADR-0596).
 */
function ownEntry(authority: OwnerVfsAuthority, path: string, read: 'readFile' | 'readdir') {
  const feature = `workbench.files.${read}(symlink)`;
  try {
    const stat = lstatOrNull(authority, path);
    if (stat?.isSymbolicLink === true) throw new NotImplementedError(feature, `${path} is a link`);
    return stat;
  } catch (error) {
    if (error instanceof VfsError && error.code === 'ELINK') {
      throw new NotImplementedError(feature, `${error.path} on the way to ${path} is a link`);
    }
    throw error;
  }
}

export function atomicFile(authority: OwnerVfsAuthority, path: string): AtomicFileEntry {
  if (ownEntry(authority, path, 'readFile')?.isFile !== true) {
    throw new Error(`No file exists at ${path}`);
  }
  const content = authority.readFileBytesSync(path);
  return {
    path,
    kind: 'file',
    size: content.byteLength,
    content,
    version: requiredVersion(authority, path),
  };
}

export function atomicDirectory(
  authority: OwnerVfsAuthority,
  path: string,
): readonly ProjectVfsDirectoryEntry[] {
  if (ownEntry(authority, path, 'readdir')?.isDirectory !== true) {
    throw new Error(`No directory exists at ${path}`);
  }
  return authority
    .readdirSync(path)
    .map((child) => {
      const childPath = `${path}/${child.name}`;
      const version = requiredVersion(authority, childPath);
      if (child.isSymbolicLink === true) {
        const target = authority.readlinkSync(childPath);
        const size = new TextEncoder().encode(target).byteLength;
        return Object.freeze({ path: childPath, kind: 'link' as const, size, version, target });
      }
      const kind = child.isDirectory ? ('dir' as const) : ('file' as const);
      const size = kind === 'dir' ? 0 : authority.statSync(childPath).size;
      if (size === undefined) throw new Error(`owner VFS file size missing for ${childPath}`);
      return Object.freeze({ path: childPath, kind, size, version });
    })
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        if (left.kind === 'dir') return -1;
        if (right.kind === 'dir') return 1;
      }
      const leftName = basename(left.path).toLowerCase();
      const rightName = basename(right.path).toLowerCase();
      return leftName < rightName
        ? -1
        : leftName > rightName
          ? 1
          : left.path.localeCompare(right.path);
    });
}
