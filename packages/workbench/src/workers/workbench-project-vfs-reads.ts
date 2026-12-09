import { VfsError, basename } from '@riftydev/vfs';
import { LinkResolvingFsSync } from '@riftydev/vfs/internal';
import type { OwnerVfsSnapshotEntry } from '../glue/owner-vfs-protocol.ts';
import { lstatOrNull } from '../glue/vfs-entries.ts';
import type { ProjectVfsDirectoryEntry } from '../workbench/project-vfs-protocol.ts';
import { createGuestLayout } from './guest-layout.ts';
import { ownerLinkRealm } from './owner-link-realm.ts';
import type { OwnerVfsAuthority } from './owner-vfs-authority.ts';

type AtomicFileEntry = Extract<OwnerVfsSnapshotEntry, { readonly kind: 'file' }>;

/** The authority, and its links followed in the project's guest namespace (ADR-0596 §2). */
export interface ProjectReads {
  readonly authority: OwnerVfsAuthority;
  readonly links: LinkResolvingFsSync;
}

export function projectReads(
  authority: OwnerVfsAuthority,
  publicRoot: string,
  projectRoot: string,
): ProjectReads {
  const layout = createGuestLayout(publicRoot, projectRoot);
  return {
    authority,
    links: new LinkResolvingFsSync(authority, { realm: ownerLinkRealm(() => layout) }),
  };
}

function requiredVersion(authority: OwnerVfsAuthority, path: string): string {
  const version = authority.versionOf(path);
  if (version === null) throw new Error(`owner VFS version missing for ${path}`);
  return version;
}

/**
 * What a read of `path` lands on: links on the way and a final one followed, as the guest's
 * `fs.readFileSync` does; `null` when nothing is there (a dangling link too). A loop is `ELOOP`.
 */
function landing({ authority, links }: ProjectReads, path: string) {
  try {
    const real = links.canonical(path, true);
    const stat = lstatOrNull(authority, real);
    return stat === null ? null : { real, stat };
  } catch (error) {
    if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
      return null;
    throw error;
  }
}

export function atomicFile(reads: ProjectReads, path: string): AtomicFileEntry {
  const at = landing(reads, path);
  if (at?.stat.isFile !== true) throw new Error(`No file exists at ${path}`);
  const content = reads.authority.readFileBytesSync(at.real);
  return {
    path,
    kind: 'file',
    size: content.byteLength,
    content,
    version: requiredVersion(reads.authority, at.real),
  };
}

export function atomicDirectory(
  reads: ProjectReads,
  path: string,
): readonly ProjectVfsDirectoryEntry[] {
  const at = landing(reads, path);
  if (at?.stat.isDirectory !== true) throw new Error(`No directory exists at ${path}`);
  const { authority } = reads;
  return authority
    .readdirSync(at.real)
    .map((child) => {
      // Listed under the path read (`ls src/lib/`), versioned where it lives.
      const childPath = `${path}/${child.name}`;
      const real = `${at.real === '/' ? '' : at.real}/${child.name}`;
      const version = requiredVersion(authority, real);
      if (child.isSymbolicLink === true) {
        const target = authority.readlinkSync(real);
        const size = new TextEncoder().encode(target).byteLength;
        return Object.freeze({ path: childPath, kind: 'link' as const, size, version, target });
      }
      const kind = child.isDirectory ? ('dir' as const) : ('file' as const);
      const size = kind === 'dir' ? 0 : authority.statSync(real).size;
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
