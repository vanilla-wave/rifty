/**
 * Bake dependency snapshots (ADR-0135): for every template that declares
 * `bakedNodeModulesUrl`, run a real `install()` into a memory VFS and write
 * the resulting node_modules + lockfile as a gzipped JSON asset under
 * `public/snapshots/`. Run via `pnpm snapshots:bake` after changing a baked
 * template's dependency maps; the asset is committed (deploys stay hermetic).
 *
 * Same installer, same shadow overrides + install-time internals shims
 * (ADR-0188), same native-dep gate as the worker — the baked tree is
 * byte-equivalent to what a worker-side install produces, shims included.
 */
// TODO(backlog: playground/baked-snapshot-regeneration)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { RegistryClient, install } from '@riftydev/npm-client';
import { createMemoryFs } from '@riftydev/vfs/internal';
import {
  buildDepSnapshot,
  serializeDepSnapshot,
  verifyDepSnapshotReplayCache,
} from '../../../packages/workbench/src/glue/dep-snapshot.ts';
import { readEffectiveDeps } from '../../../packages/workbench/src/glue/install-stamp.ts';
import {
  inspectProjectDefinition,
  projects,
} from '../../../packages/workbench/src/workbench/project-definition.ts';
import { finalizePackageInstallFiles } from '../../../packages/workbench/src/workers/package-install-finalizer.ts';
import {
  type ShadowRuntimeTier,
  builtinRecipeById,
} from '../../../tools/shadow-registry/src/internal/index.ts';
import {
  type TracedLock,
  lockTree,
  registryDist,
  untraceLockfile,
} from '../../../tools/shadow-registry/tools/untrace-lockfile.ts';
import { buildProjectPackageJson } from '../src/templates/project-spec.ts';
import { allProjectSpecs } from '../src/templates/registry.ts';
import { assertRollupWasmNodeLockstep } from '../src/templates/rollup-lockstep.ts';
import { type BakedSnapshotOutput, emitBakedSnapshotOutputs } from './baked-snapshot-identities.ts';

const ROOT = '/workspace';
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../public');
const identityManifestPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../src/generated/baked-snapshot-identities.json',
);
// D-004: env-overridable; npmjs is the canonical default for this build tool
// (the in-browser proxy route is meaningless in Node).
const registryBaseUrl = process.env.REGISTRY_BASE_URL ?? 'https://registry.npmjs.org';
const decoder = new TextDecoder('utf-8', { fatal: true });
// `--replay-committed-lockfile`: re-bake an installer/transform change over the
// committed snapshot's exact pins (lockfile replay, ADR-0023) instead of
// re-resolving ranges against today's registry.
// `--untrace-committed-lockfile` (implies replay): after a shadow catalog change (ADR-0543: an older
// catalog's trace is not replayed) the trace is dropped first; the pins must come back unchanged.
const untraceCommittedLockfile = process.argv.includes('--untrace-committed-lockfile');
const replayCommittedLockfile =
  untraceCommittedLockfile || process.argv.includes('--replay-committed-lockfile');

interface CommittedPins {
  readonly packageJsonText: string;
  readonly lockfile: string;
  readonly tarballCache: {
    readonly root: string;
    readonly files: readonly { path: string; encoding: string; content: string }[];
  };
}

/** The committed snapshot's lockfile + replay cache (shadow pins need their cached bytes). */
function committedPins(url: string): CommittedPins {
  const path = join(publicDir, ...url.replace(/^\/+/, '').split('/'));
  const snapshot = JSON.parse(
    gunzipSync(readFileSync(path)).toString('utf8'),
  ) as Partial<CommittedPins>;
  if (typeof snapshot.lockfile !== 'string' || snapshot.tarballCache === undefined) {
    throw new Error(`${path}: committed snapshot has no lockfile/replay cache`);
  }
  return snapshot as CommittedPins;
}

/**
 * The tier committed pins were resolved in: the one their recorded shadow recipes carry. Read from the
 * recipe ids, not the strict trace reader: after a catalog change (untrace) the trace is stale by design.
 */
function pinsRuntimeTier(id: string, lockfile: string): ShadowRuntimeTier | undefined {
  const entries = (
    JSON.parse(lockfile) as {
      packages: Record<string, { readonly version?: string; readonly riftyShadowRecipe?: string }>;
    }
  ).packages;
  const tiers = new Set<ShadowRuntimeTier>();
  for (const { version, riftyShadowRecipe } of Object.values(entries)) {
    if (riftyShadowRecipe === undefined) continue;
    const recipe =
      version === undefined ? undefined : builtinRecipeById(riftyShadowRecipe, version);
    if (recipe === undefined)
      throw new Error(
        `bake(${id}): committed pin recipe ${riftyShadowRecipe} is not in the catalog`,
      );
    if (recipe.runtimeTier !== undefined) tiers.add(recipe.runtimeTier);
  }
  if (tiers.size > 1) throw new Error(`bake(${id}): committed pins mix runtime tiers`);
  return [...tiers][0];
}

function finalProjectPackageJson(spec: ReturnType<typeof allProjectSpecs>[number]): string {
  const packageJson = buildProjectPackageJson(spec).json;
  if (spec.runtime !== 'vite') return packageJson;
  const definition = inspectProjectDefinition(
    projects.vite({
      id: `snapshot-bake:${spec.id}`,
      files: { '/package.json': packageJson },
    }),
  );
  const bytes = definition.files['/package.json'];
  if (bytes === undefined) throw new Error(`bake(${spec.id}): Workbench omitted package.json`);
  return decoder.decode(bytes);
}

const baked = allProjectSpecs().filter((spec) => spec.bakedNodeModulesUrl);
if (baked.length === 0) {
  console.log('no templates declare bakedNodeModulesUrl — nothing to bake');
}

const outputs: BakedSnapshotOutput[] = [];
for (const spec of baked) {
  const url = spec.bakedNodeModulesUrl;
  if (!url) continue;
  const requestedDeps = { ...spec.install, ...(spec.devDependencies ?? {}) };
  console.log(`baking ${spec.id} (${JSON.stringify(requestedDeps)}) from ${registryBaseUrl}…`);

  const { vfs, fsSync } = createMemoryFs();
  await vfs.mkdir(ROOT, { recursive: true });
  const packageJson = finalProjectPackageJson(spec);
  await vfs.writeFile(`${ROOT}/package.json`, packageJson);
  // A template whose manifest changed has no committed pins to replay: it resolves afresh.
  const committed = replayCommittedLockfile ? committedPins(url) : null;
  const pins = committed?.packageJsonText === packageJson ? committed : null;
  if (committed !== null && pins === null) console.log(`  ${spec.id}: manifest changed, resolving`);
  if (pins !== null) {
    const seeded = untraceCommittedLockfile
      ? `${JSON.stringify(
          (
            await untraceLockfile(
              JSON.parse(pins.lockfile) as TracedLock,
              registryDist(registryBaseUrl),
            )
          ).lockfile,
          null,
          2,
        )}\n`
      : pins.lockfile;
    await vfs.writeFile(`${ROOT}/package-lock.json`, seeded);
    for (const file of pins.tarballCache.files) {
      const cachePath = `${pins.tarballCache.root}/${file.path}`;
      await vfs.mkdir(dirname(cachePath), { recursive: true });
      await vfs.writeFile(cachePath, Buffer.from(file.content, file.encoding as BufferEncoding));
    }
  }

  const registry = new RegistryClient({
    baseUrl: registryBaseUrl,
    fetch: (input, init) => fetch(input, init),
  });
  // Replayed pins keep the tier they were baked in (restore reprojects them); a fresh resolution
  // takes the owner's (owner-package-state): COI. Vite 8.4.1's lightningcss has no no-COI admission.
  const runtimeTier = pins === null ? 'coi' : pinsRuntimeTier(spec.id, pins.lockfile);
  const result = await install({
    vfs,
    cwd: ROOT,
    registry,
    ...(runtimeTier === undefined ? {} : { runtimeTier }),
  });
  assertRollupWasmNodeLockstep(spec.id, result.lockfile);
  await finalizePackageInstallFiles({ root: ROOT, fs: fsSync });

  const deps = await readEffectiveDeps(vfs, ROOT);
  if (!deps) throw new Error(`bake(${spec.id}): package.json unreadable after install`);
  const snapshot = buildDepSnapshot(fsSync, ROOT, {
    templateId: spec.id,
    deps,
    packages: result.packages.length,
  });
  await verifyDepSnapshotReplayCache(snapshot);
  if (
    pins !== null &&
    (untraceCommittedLockfile
      ? lockTree(snapshot.lockfile) !== lockTree(pins.lockfile)
      : snapshot.lockfile !== pins.lockfile)
  ) {
    throw new Error(`bake(${spec.id}): replay changed the committed lockfile pins`);
  }

  const json = serializeDepSnapshot(snapshot);
  const gz = gzipSync(Buffer.from(json), { level: 9 });
  const outPath = join(publicDir, ...url.replace(/^\/+/, '').split('/'));
  outputs.push({
    id: spec.id,
    assetUrl: url,
    serializedBytes: Buffer.from(json),
    compressedBytes: gz,
  });
  console.log(
    `  ${spec.id}: ${result.packages.length} packages, ${(json.length / 1e6).toFixed(1)} MB json → ${(gz.length / 1e6).toFixed(1)} MB gz → ${outPath}`,
  );
}

await emitBakedSnapshotOutputs(outputs, {
  async writeArtifact(assetUrl, bytes) {
    const outPath = join(publicDir, ...assetUrl.replace(/^\/+/, '').split('/'));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, bytes);
  },
  async writeIdentityManifest(contents) {
    mkdirSync(dirname(identityManifestPath), { recursive: true });
    writeFileSync(identityManifestPath, contents);
  },
});
