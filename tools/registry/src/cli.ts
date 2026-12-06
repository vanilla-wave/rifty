#!/usr/bin/env node
/**
 * Snapshot maintenance (ADR-0584):
 *   record -- <lane command>  run a gate lane against the live registry, keep every answer it read
 *   fetch                     lane-start step: every blob present and verified (store bundles, registry tarballs)
 *   refresh                   re-ask the registry every mutable answer (packuments, 4xx); tarballs are immutable
 *   pack                      bundle unpacked blobs for the store (publishability-checked)
 *   upload                    put outbox bundles on the store release (publishes: confirm first)
 * record/refresh merge into the manifest; exit 1 when a journal line could not be merged.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishViolations } from './publish-check.ts';
import {
  DEFAULT_BLOB_DIR,
  MANIFEST_PATH,
  OUTBOX_DIR,
  REPO_ROOT,
  registryUpstream,
} from './registry-config.ts';
import { createRegistryHandler } from './registry-handler.ts';
import { BUNDLE_SUFFIX, ensureBlobs, outboxBundles, packPending } from './snapshot-bundles.ts';
import {
  type SnapshotManifest,
  isImmutableEntry,
  mergeJournal,
  readManifest,
  snapshotRecordedAt,
  withManifestLock,
  writeManifest,
} from './snapshot-store.ts';

const env = process.env;
const manifestPath = env.RIFTY_REGISTRY_MANIFEST ?? MANIFEST_PATH;
const blobDir = env.RIFTY_REGISTRY_BLOBS ?? DEFAULT_BLOB_DIR;
const outbox = env.RIFTY_REGISTRY_OUTBOX ?? OUTBOX_DIR;

function baseManifest(upstream: string): SnapshotManifest {
  if (!existsSync(manifestPath)) return { version: 1, upstream, entries: {} };
  const manifest = readManifest(manifestPath);
  // One snapshot, one registry: answers from a mirror never mix in (and never name its host).
  if (manifest.upstream !== upstream) {
    throw new Error(`snapshot was recorded from ${manifest.upstream}; this run asks ${upstream}`);
  }
  return manifest;
}

function merge(journalDir: string, upstream: string): number {
  const result = withManifestLock(manifestPath, () => {
    const merged = mergeJournal(baseManifest(upstream), journalDir, blobDir);
    writeManifest(manifestPath, merged.manifest);
    return merged;
  });
  rmSync(journalDir, { recursive: true, force: true });
  console.log(
    `[rifty-registry] +${result.added} new, ${result.replaced} changed, ${Object.keys(result.manifest.entries).length} total → ${manifestPath}`,
  );
  for (const line of result.refused) console.error(`[rifty-registry] not merged: ${line}`);
  return result.refused.length;
}

function record(command: string[]): number {
  if (command.length === 0) {
    console.error('Usage: pnpm registry:record -- <lane command>');
    return 2;
  }
  const upstream = registryUpstream(env);
  baseManifest(upstream);
  const journalDir = mkdtempSync(join(tmpdir(), 'rifty-registry-journal-'));
  const [program, ...args] = command as [string, ...string[]];
  const lane = spawnSync(program, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...env,
      RIFTY_REGISTRY: 'record',
      RIFTY_REGISTRY_JOURNAL: journalDir,
      RIFTY_REGISTRY_BLOBS: blobDir,
      RIFTY_REGISTRY_UPSTREAM: upstream,
    },
  });
  const refused = merge(journalDir, upstream);
  if (lane.status !== 0)
    console.error(`[rifty-registry] lane exited ${lane.status ?? lane.signal}`);
  return refused > 0 ? 1 : (lane.status ?? 1);
}

/** Every mutable key re-asked through the same recorder a lane uses. */
async function refresh(): Promise<number> {
  const upstream = registryUpstream(env);
  const manifest = baseManifest(upstream);
  const journalDir = mkdtempSync(join(tmpdir(), 'rifty-registry-journal-'));
  const handler = createRegistryHandler({ mode: 'record', blobDir, upstream, journalDir });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const keys = Object.entries(manifest.entries)
    .filter(([key, entry]) => !isImmutableEntry(key, entry))
    .map(([key]) => key);
  const failed: string[] = [];
  const queue = [...keys];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
        const [, path, corgi] = key.split(' ');
        const response = await fetch(`${origin}${path}`, {
          headers: corgi ? { accept: 'application/vnd.npm.install-v1+json' } : {},
        });
        await response.arrayBuffer();
        if (response.status >= 500 || response.status === 429)
          failed.push(`${key}: ${response.status}`);
      }
    }),
  );
  await new Promise((resolve) => server.close(resolve));
  for (const f of failed) console.error(`[rifty-registry] not refreshed: ${f}`);
  return merge(journalDir, upstream) + failed.length > 0 ? 1 : 0;
}

function pack(): number {
  return withManifestLock(manifestPath, () => {
    const manifest = readManifest(manifestPath);
    // Everything that would be uploaded, i.e. every unpacked mutable answer.
    const pending = Object.entries(manifest.entries)
      .filter(([k, e]) => e.bundle === undefined && !isImmutableEntry(k, e))
      .map(([k]) => k);
    const violations = publishViolations(manifest, blobDir, pending);
    for (const v of violations) console.error(`[rifty-registry] not publishable: ${v}`);
    if (violations.length > 0) return 1;
    const result = packPending(manifest, blobDir, outbox);
    writeManifest(manifestPath, result.manifest);
    console.log(
      result.bundle === undefined
        ? '[rifty-registry] nothing to pack'
        : `[rifty-registry] packed ${result.blobs} blob(s) → ${join(outbox, `${result.bundle}${BUNDLE_SUFFIX}`)}; next: pnpm registry:upload`,
    );
    return 0;
  });
}

/** `<store>` = `https://<host>/<owner>/<repo>/releases/download/<tag>/`: the one fixed release. */
function upload(): number {
  const { store } = readManifest(manifestPath);
  const match = /\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/$/.exec(store ?? '');
  if (match === null) throw new Error(`manifest store is not a release download URL: ${store}`);
  const [, owner, repo, tag] = match;
  const bundles = outboxBundles(outbox);
  if (bundles.length === 0) {
    console.log('[rifty-registry] outbox empty');
    return 0;
  }
  const result = spawnSync(
    'gh',
    [
      'release',
      'upload',
      tag as string,
      ...bundles.map((b) => join(outbox, b)),
      '--repo',
      `${owner}/${repo}`,
    ],
    { stdio: 'inherit' },
  );
  if (result.status === 0) for (const b of bundles) rmSync(join(outbox, b));
  return result.status ?? 1;
}

/** Fails as itself, before any test: never read as a test red. */
async function fetchBlobs(): Promise<number> {
  try {
    const manifest = readManifest(manifestPath);
    const { fetched } = await ensureBlobs(manifest, blobDir);
    console.log(
      `[rifty-registry] snapshot recorded from ${snapshotRecordedAt(manifest) ?? '-'} verified${fetched.length > 0 ? `; fetched ${fetched.join(', ')}` : ' (all local)'}`,
    );
    return 0;
  } catch (error) {
    console.error(`[rifty-registry] ${(error as Error).message}`);
    return 1;
  }
}

const [subcommand, ...rest] = process.argv.slice(2);
const separator = rest.indexOf('--');
const commands: Record<string, () => number | Promise<number>> = {
  record: () => record(separator === -1 ? rest : rest.slice(separator + 1)),
  fetch: fetchBlobs,
  refresh,
  pack,
  upload,
};
const run = commands[subcommand ?? ''];
if (run === undefined) {
  console.error(
    'Usage: tools/registry/src/cli.ts record -- <cmd> | fetch | refresh | pack | upload',
  );
  process.exit(2);
}
process.exit(await run());
