#!/usr/bin/env node
/**
 * `pnpm check:registry-snapshot` (ADR-0584): static, no lane, no network.
 * Red when the oldest mutable answer is older than `MAX_AGE_DAYS` at the HEAD
 * commit's time (never the wall clock: one commit, one verdict), when a
 * mutable entry is not in a store bundle, a tarball lacks its integrity or sits
 * in the store, or an entry carries a field or header the store may not publish. Blob bytes are proven where they are used: a
 * replay server verifies every blob before it starts.
 */
import { execFileSync } from 'node:child_process';
import { MANIFEST_PATH } from './registry-config.ts';
import {
  KEPT_HEADERS,
  type SnapshotEntry,
  type SnapshotManifest,
  isImmutableEntry,
  readManifest,
  snapshotAge,
} from './snapshot-store.ts';

export const MAX_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIELDS = new Set([
  'status',
  'headers',
  'sha256',
  'size',
  'recordedAt',
  'integrity',
  'bundle',
]);

export const REFRESH_COMMAND =
  'pnpm registry:refresh && pnpm registry:pack && pnpm registry:upload (ADR-0584 §Refresh)';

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

export function snapshotViolations(manifest: SnapshotManifest, now: Date): string[] {
  const violations: string[] = [];
  const age = snapshotAge(manifest, now);
  if (age === undefined) violations.push('registry snapshot has no mutable answer');
  else if (age > MAX_AGE_DAYS * DAY_MS) {
    violations.push(
      `registry snapshot is ${(age / DAY_MS).toFixed(1)} days old (max ${MAX_AGE_DAYS}): ${REFRESH_COMMAND}`,
    );
  }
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

/** The checked commit's committer time: rerunning a commit's gate never flips its verdict. */
export function commitTime(cwd = process.cwd()): Date {
  return new Date(
    execFileSync('git', ['log', '-1', '--format=%cI'], { cwd, encoding: 'utf8' }).trim(),
  );
}

if (import.meta.main) {
  const manifest = readManifest(process.env.RIFTY_REGISTRY_MANIFEST ?? MANIFEST_PATH);
  const violations = snapshotViolations(manifest, commitTime());
  for (const v of violations) console.error(`check:registry-snapshot: ${v}`);
  if (violations.length > 0) process.exit(1);
  console.log(
    `check:registry-snapshot: ${Object.keys(manifest.entries).length} entries, fresh and packed`,
  );
}
