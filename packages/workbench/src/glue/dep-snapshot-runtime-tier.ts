import { Buffer } from '@riftydev/io';
import type { Lockfile } from '@riftydev/npm-client';
import { reprojectShadowLockfile } from '@riftydev/npm-client/internal';
import type { ShadowRuntimeTier } from '@riftydev/shadow-registry/internal';
import type { DepSnapshot } from './dep-snapshot.ts';
import {
  installArtifactIdentity,
  installArtifactIdentityForTier,
} from './install-artifact-identity.ts';

/**
 * A snapshot of another rifty build is refused as a snapshot, before its lock trace is decoded:
 * its lock lives inside the artifact, so the lock-trace remedy (delete package-lock.json) does not apply.
 */
export function assertCurrentDepSnapshotIdentity(snapshot: DepSnapshot): void {
  if (
    snapshot.installArtifactIdentity !== installArtifactIdentity &&
    snapshot.installArtifactIdentity !== installArtifactIdentityForTier('coi')
  ) {
    throw new Error(
      'Dependency snapshot install-artifact identity mismatch: it was produced by another rifty build; produce the snapshot again with this rifty',
    );
  }
}

/** Caller validates the profile/lock and any replay-cache integrity first; only generated facade bytes may change. */
export function projectDependencySnapshotTier(
  snapshot: DepSnapshot,
  runtimeTier?: ShadowRuntimeTier,
): DepSnapshot {
  if (runtimeTier === undefined) return snapshot;
  assertCurrentDepSnapshotIdentity(snapshot);
  const selectedIdentity = installArtifactIdentityForTier(runtimeTier);
  if (snapshot.lockfile.length === 0)
    return snapshot.installArtifactIdentity === selectedIdentity
      ? snapshot
      : { ...snapshot, installArtifactIdentity: selectedIdentity };
  const result = reprojectShadowLockfile(JSON.parse(snapshot.lockfile) as Lockfile, runtimeTier);
  if (result.replacements.length === 0)
    return snapshot.installArtifactIdentity === selectedIdentity
      ? snapshot
      : { ...snapshot, installArtifactIdentity: selectedIdentity };
  let files = [...snapshot.nodeModules.files];
  let directories = [...(snapshot.nodeModules.directories ?? [])];
  let links = [...(snapshot.nodeModules.links ?? [])];
  const modes = { ...snapshot.nodeModules.modes };
  for (const replacement of result.replacements) {
    const root = replacement.installPath.slice('node_modules/'.length);
    const prefix = `${root}/`;
    const replaced = (path: string): boolean => path === root || path.startsWith(prefix);
    files = files.filter((file) => !file.path.startsWith(prefix));
    directories = directories.filter((path) => !replaced(path));
    // The facade replaces the whole package: its links and modes go with it (files are 0o644).
    links = links.filter((link) => !replaced(link.path));
    for (const path of Object.keys(modes)) if (replaced(path)) delete modes[path];
    for (const file of replacement.files) {
      const path = `${prefix}${file.path}`;
      files.push({
        path,
        encoding: 'base64',
        content: Buffer.from(file.content).toString('base64'),
      });
      const parts = path.split('/');
      for (let count = 1; count < parts.length; count++)
        directories.push(parts.slice(0, count).join('/'));
    }
  }
  return {
    ...snapshot,
    installArtifactIdentity: selectedIdentity,
    lockfile: JSON.stringify(result.lockfile),
    nodeModules: {
      ...snapshot.nodeModules,
      files: files.sort((a, b) => a.path.localeCompare(b.path)),
      directories: [...new Set(directories)].sort(),
      ...(snapshot.nodeModules.version === 2 ? { links, modes } : {}),
    },
  };
}
