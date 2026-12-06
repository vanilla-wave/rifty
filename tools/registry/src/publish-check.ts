/**
 * What `registry:pack` may put in the public store (ADR-0584 §Publication):
 * response bodies and the kept headers only. Request headers never reach the
 * store (the recorder forwards only `accept` and keeps no request data), so a
 * credential has no path in; an internal mirror would show as its host in
 * `dist.tarball` — ADR-0583's denied labels, tarballs read decompressed.
 */
import { linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkInternalHosts } from '../../checks/internal-hosts.mjs';
import { entryViolations } from './check-snapshot.ts';
import type { SnapshotManifest } from './snapshot-store.ts';

/** Violations for the entries `keys` (all when omitted); empty = publishable. */
export function publishViolations(
  manifest: SnapshotManifest,
  blobDir: string,
  keys: readonly string[] = Object.keys(manifest.entries),
  denied?: Parameters<typeof checkInternalHosts>[2],
): string[] {
  const violations: string[] = [];
  // Beside the blobs: hard links need one filesystem.
  const work = mkdtempSync(join(dirname(blobDir), 'publish-'));
  const paths: string[] = [];
  const keyOf = new Map<string, string>();
  try {
    for (const key of keys) {
      const entry = manifest.entries[key];
      if (entry === undefined) continue;
      violations.push(...entryViolations(key, entry));
      const blob = join(blobDir, entry.sha256.slice(0, 2), entry.sha256);
      const bytes = readFileSync(blob);
      // Tarballs are gzip: the internal-host check reads `.tgz` decompressed.
      const name = bytes[0] === 0x1f && bytes[1] === 0x8b ? `${entry.sha256}.tgz` : entry.sha256;
      if (!keyOf.has(name)) {
        linkSync(blob, join(work, name));
        paths.push(name);
        keyOf.set(name, key);
      }
    }
    const { violations: hosts } = checkInternalHosts(work, paths, denied);
    for (const v of hosts) {
      const name = v.split(/[: ]/, 1)[0] ?? '';
      violations.push(`${keyOf.get(name) ?? name}: ${v.slice(name.length + 1).trim()}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return violations;
}
