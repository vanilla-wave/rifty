/** Env → handler options for `/npm-registry` (ADR-0584). One explicit switch: `RIFTY_REGISTRY`. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RegistryHandlerOptions, RegistryMode } from './registry-handler.ts';
import { ensureBlobs } from './snapshot-bundles.ts';
import { readManifest } from './snapshot-store.ts';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const SNAPSHOT_DIR = join(REPO_ROOT, 'tools/registry/snapshot');
export const MANIFEST_PATH = join(SNAPSHOT_DIR, 'manifest.json');
/** Local, uncommitted: blobs live in the store (ADR-0584 §Store); this is their verified copy. */
export const CACHE_DIR = join(REPO_ROOT, 'node_modules/.cache/rifty-registry');
export const DEFAULT_BLOB_DIR = join(CACHE_DIR, 'blobs');
export const OUTBOX_DIR = join(CACHE_DIR, 'outbox');

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Unset is `live` only off CI (a human's `pnpm dev`); on CI every lane must
 * say which registry it reads, so a new lane cannot reach live by omission.
 */
export function registryMode(env: Env): RegistryMode {
  const mode = env.RIFTY_REGISTRY;
  if (mode === 'replay' || mode === 'record' || mode === 'live') return mode;
  if (mode === undefined && env.CI === undefined) return 'live';
  throw new Error(
    `RIFTY_REGISTRY must be replay | record | live${mode === undefined ? ' on CI' : `, got ${JSON.stringify(mode)}`}`,
  );
}

/** Upstream from env, else the repo's own npm config (`.npmrc` `registry=`): never a literal here (D-004). */
export function registryUpstream(env: Env): string {
  const fromEnv = env.RIFTY_REGISTRY_UPSTREAM;
  if (fromEnv !== undefined && fromEnv !== '')
    return fromEnv.endsWith('/') ? fromEnv : `${fromEnv}/`;
  const npmrc = readFileSync(join(REPO_ROOT, '.npmrc'), 'utf8');
  const line = /^registry=(.+)$/m.exec(npmrc)?.[1]?.trim();
  if (line === undefined) throw new Error('no RIFTY_REGISTRY_UPSTREAM and no registry= in .npmrc');
  return line.endsWith('/') ? line : `${line}/`;
}

/**
 * Handler options for the mode `env` names. Replay first makes every recorded
 * blob present and verified (fetching store bundles), so a server that starts
 * can answer every recorded request.
 */
export async function prepareRegistry(env: Env): Promise<RegistryHandlerOptions> {
  const mode = registryMode(env);
  const blobDir = env.RIFTY_REGISTRY_BLOBS ?? DEFAULT_BLOB_DIR;
  if (mode === 'replay') {
    const manifest = readManifest(env.RIFTY_REGISTRY_MANIFEST ?? MANIFEST_PATH);
    const { fetched } = await ensureBlobs(manifest, blobDir);
    if (fetched.length > 0) console.log(`[rifty-registry] fetched ${fetched.length} bundle(s)`);
    return { mode, blobDir, manifest, missLog: env.RIFTY_REGISTRY_MISSES };
  }
  if (mode === 'record' && env.RIFTY_REGISTRY_JOURNAL === undefined) {
    throw new Error('RIFTY_REGISTRY=record runs under `pnpm registry:record -- <lane command>`');
  }
  return { mode, blobDir, upstream: registryUpstream(env), journalDir: env.RIFTY_REGISTRY_JOURNAL };
}
