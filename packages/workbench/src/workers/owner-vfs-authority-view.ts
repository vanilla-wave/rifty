import type { LinkResolvingFsSync } from '@riftydev/vfs/internal';
import type { OwnerVfsAuthority } from './owner-vfs-authority.ts';

/**
 * `authority` whose FsSync members follow links through `view` (a link view over it that reads a
 * guest's link in the guest namespace, ADR-0596 §2), for owner code reading project paths
 * (package state). Its own members are the authority's. A guest-facing store (the terminal
 * namespace, sync RPC) takes the authority itself: links unresolved.
 */
export function followingOwnerAuthority(
  authority: OwnerVfsAuthority,
  view: LinkResolvingFsSync,
): OwnerVfsAuthority {
  return Object.freeze({
    get ownerEpoch() {
      return authority.ownerEpoch;
    },
    get treeRevision() {
      return authority.treeRevision;
    },
    existsSync: (path) => view.existsSync(path),
    readFileBytesSync: (path) => view.readFileBytesSync(path),
    readFileRangeSync: (path, position, length) => view.readFileRangeSync(path, position, length),
    writeFileSync: (path, data, mode) => view.writeFileSync(path, data, mode),
    writeFileRangeSync: (path, data, position) => view.writeFileRangeSync(path, data, position),
    syncFile: (path) => view.syncFile(path),
    readdirSync: (path) => view.readdirSync(path),
    mkdirSync: (path, options) => view.mkdirSync(path, options),
    rmSync: (path, options) => view.rmSync(path, options),
    statSync: (path) => view.statSync(path),
    statSyncOrNull: (path) => view.statSyncOrNull(path),
    utimes: (path, atime, mtime) => view.utimes(path, atime, mtime),
    copyFileSync: (source, target) => view.copyFileSync(source, target),
    cpSync: (source, target, options) => view.cpSync(source, target, options),
    renameSync: (source, target) => view.renameSync(source, target),
    lstatSync: (path) => view.lstatSync(path),
    readlinkSync: (path) => view.readlinkSync(path),
    symlinkSync: (target, path) => view.symlinkSync(target, path),
    chmodSync: (path, mode) => view.chmodSync(path, mode),
    lutimesSync: (path, atime, mtime) => view.lutimesSync(path, atime, mtime),
    realpathSync: (path) => view.realpathSync(path),
    versionOf: (path) => authority.versionOf(path),
    snapshot: () => authority.snapshot(),
    validateHostCommit: (request) => authority.validateHostCommit(request),
    applyHostCommit: (request) => authority.applyHostCommit(request),
    admitHostCommit: (request, execute, publish) =>
      authority.admitHostCommit(request, execute, publish),
    assertPortablePaths: (paths) => authority.assertPortablePaths(paths),
    flush: (options) => authority.flush(options),
    fence: async () => authority.fence?.(),
  } satisfies OwnerVfsAuthority);
}
