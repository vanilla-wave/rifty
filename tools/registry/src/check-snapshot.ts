#!/usr/bin/env node
/**
 * `pnpm check:registry-snapshot` (ADR-0584): static, no lane, no network, no
 * clock — a function of the tree. Red when a mutable entry is not in a store
 * bundle, a tarball lacks its integrity or sits in the store, or an entry is not
 * content-addressed or carries a field or header the store may not publish.
 * Age is the scheduled canary's (ADR-0584 §Freshness). Blob bytes are proven
 * where they are used: a replay server verifies every blob before it starts.
 */
import { MANIFEST_PATH } from './registry-config.ts';
import {
  KEPT_HEADERS,
  type SnapshotEntry,
  type SnapshotManifest,
  isImmutableEntry,
  readManifest,
  snapshotRecordedAt,
} from './snapshot-store.ts';

const FIELDS = new Set([
  'status',
  'headers',
  'sha256',
  'size',
  'recordedAt',
  'integrity',
  'bundle',
]);

/** What the public store may carry for one entry: its own fields, the kept headers. */
export function entryViolations(key: string, entry: SnapshotEntry): string[] {
  const violations: string[] = [];
  if (!/^[0-9a-f]{64}$/.test(entry.sha256)) violations.push(`${key}: no sha256 address`);
  for (const field of Object.keys(entry)) {
    if (!FIELDS.has(field)) violations.push(`${key}: unexpected field ${field}`);
  }
  for (const header of Object.keys(entry.headers)) {
    if (!(KEPT_HEADERS as readonly string[]).includes(header)) {
      violations.push(`${key}: header ${header} is not publishable`);
    }
  }
  return violations;
}

export function snapshotViolations(manifest: SnapshotManifest): string[] {
  const violations: string[] = [];
  if (manifest.store === undefined) violations.push('registry snapshot names no store');
  for (const [key, entry] of Object.entries(manifest.entries)) {
    violations.push(...entryViolations(key, entry));
    if (isImmutableEntry(key, entry)) {
      if (entry.integrity === undefined) violations.push(`${key}: tarball without integrity`);
      if (entry.bundle !== undefined) violations.push(`${key}: tarball in the store`);
    } else if (entry.bundle === undefined) {
      violations.push(`${key}: not in a store bundle — pnpm registry:pack && pnpm registry:upload`);
    }
  }
  return violations;
}

if (import.meta.main) {
  const manifest = readManifest(process.env.RIFTY_REGISTRY_MANIFEST ?? MANIFEST_PATH);
  const violations = snapshotViolations(manifest);
  for (const v of violations) console.error(`check:registry-snapshot: ${v}`);
  if (violations.length > 0) process.exit(1);
  console.log(
    `check:registry-snapshot: ${Object.keys(manifest.entries).length} entries, packed; recorded from ${snapshotRecordedAt(manifest) ?? 'no mutable answer'}`,
  );
}
