import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { RegistryClient, serializePackageJson } from '@riftydev/npm-client';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { produceDependencySnapshot } from '../glue/dep-snapshot-producer.ts';
import { decodeDepSnapshotTar } from '../glue/dep-snapshot-tar.ts';
import {
  type DepSnapshot,
  parseDepSnapshot,
  prepareDepSnapshotForRuntimeTier,
  serializeDepSnapshot,
  serializeDepSnapshotTar,
} from '../glue/dep-snapshot.ts';
import { readInstallStampSync, stampTrusted } from '../glue/install-stamp.ts';
import { SyncMirrorVfs } from '../glue/sync-mirror-vfs.ts';
import { createOwnerPackageState } from './owner-package-state.ts';
import { createOwnerVfsAuthorityComposition } from './owner-vfs-authority.ts';
import {
  type OpenedPlaygroundProject,
  createPlaygroundProjectAuthority,
} from './playground-project-authority.ts';
import {
  DurableOwnerFs,
  type ExactFsTree,
  snapshotExactFsTree,
} from './test-fixtures/durable-owner-fs.ts';
import {
  type SavedSnapshotFixture,
  installSnapshotNetwork,
  savedSnapshotDefinition,
} from './test-fixtures/snapshot-saved-state.ts';
import { workbenchFirstMaterializationPackageConfig } from './workbench-package-config.ts';

const registryUrl = 'https://snapshot-registry.test';
const source = "console.log('snapshot validation fixture');\n";
const decoder = new TextDecoder();
type Fault = 'corrupt-replay-cache' | 'missing-replay-cache' | 'incompatible-install-artifact';
let valid: SavedSnapshotFixture;
let cacheApplication: SavedSnapshotFixture;
let frozenApplication: SavedSnapshotFixture;

/** The COI owner's projection of the no-COI-produced lightningcss fact: same pins, COI recipe id. */
function coiProjection(lockfile: string): unknown {
  const lock = JSON.parse(lockfile) as {
    packages: Record<string, Record<string, unknown>>;
    rifty: { shadowSubstitutions: { applied: Record<string, unknown>[] } };
  };
  const coi = 'rifty.shadow-substitution.lightningcss.wasm.v1';
  return {
    ...lock,
    packages: {
      ...lock.packages,
      'node_modules/lightningcss': {
        ...lock.packages['node_modules/lightningcss'],
        riftyShadowRecipe: coi,
      },
    },
    rifty: {
      ...lock.rifty,
      shadowSubstitutions: {
        ...lock.rifty.shadowSubstitutions,
        applied: lock.rifty.shadowSubstitutions.applied.map((fact) => ({
          ...fact,
          substitutionId: coi,
          recipeDigest: expect.any(String),
        })),
      },
    },
  };
}
let invalid: Readonly<Record<Fault, SavedSnapshotFixture>>;

async function produceLightningSnapshot(
  version = '1.0.0',
  profile: 'replay' | 'frozen' = 'replay',
): Promise<SavedSnapshotFixture> {
  const fixtureRoot = new URL('../../../../tools/shadow-registry/src/fixtures/', import.meta.url);
  const metadata = JSON.parse(
    await readFile(new URL('lightningcss-wasm-1.32.0-registry.json', fixtureRoot), 'utf8'),
  ) as {
    readonly name: string;
    readonly version: string;
    readonly dist: { readonly integrity: string };
  };
  const lock = JSON.parse(
    await readFile(
      new URL(
        '../../../../tests/e2e/fixtures/npm-lock-replay/vite8/package-lock.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as {
    readonly packages: Readonly<Record<string, unknown>>;
  };
  const nativePin = lock.packages['node_modules/lightningcss'];
  expect(nativePin, 'real caller lock must contain the native source pin').toBeDefined();
  const tarball = new Uint8Array(
    await readFile(new URL('lightningcss-wasm-1.32.0.tgz', fixtureRoot)),
  );
  const tarballUrl = `${registryUrl}/lightningcss-wasm/-/lightningcss-wasm-1.32.0.tgz`;
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    if (url === `${registryUrl}/lightningcss-wasm`)
      return Response.json({
        name: metadata.name,
        'dist-tags': { latest: metadata.version },
        versions: {
          [metadata.version]: { ...metadata, dist: { ...metadata.dist, tarball: tarballUrl } },
        },
      });
    if (url === tarballUrl) return new Response(tarball.slice());
    throw new Error(`Unexpected producer network: ${url}`);
  });
  const manifest = {
    name: 'apply-validation',
    version,
    dependencies: { lightningcss: '^1.32.0' },
  };
  const produced = await produceDependencySnapshot({
    templateId: 'saved-ms',
    registryUrl,
    packageJsonText: serializePackageJson(manifest),
    packageLockText: JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      lockfileVersion: 3,
      requires: true,
      packages: { '': manifest, 'node_modules/lightningcss': nativePin },
    }),
    profile,
  });
  expect(requests).toEqual([`${registryUrl}/lightningcss-wasm`, tarballUrl]);
  const payload = parseDepSnapshot(
    JSON.stringify(decodeDepSnapshotTar(new Uint8Array(gunzipSync(produced.archive)))),
  );
  const descriptor = {
    snapshotId: produced.snapshotId,
    templateId: payload.templateId,
    assetUrl: `https://host.test/lightning-${profile}-${version}.tar.gz`,
  };
  if (profile === 'frozen') {
    expect(payload).toMatchObject({ version: 5, profile: 'frozen', tarballCache: { files: [] } });
    return { ...produced, payload, descriptor };
  }
  expect(payload.tarballCache.files).toHaveLength(1);
  const cached = payload.tarballCache.files[0];
  expect(cached).toBeDefined();
  if (cached === undefined) throw new Error('real producer omitted LightningCSS replay bytes');
  expect(
    Buffer.compare(
      Uint8Array.from(atob(cached.content), (character) => character.charCodeAt(0)),
      tarball,
    ),
  ).toBe(0);
  return { ...produced, payload, descriptor };
}

function invalidArtifact(fault: Fault): SavedSnapshotFixture {
  const payload =
    fault === 'incompatible-install-artifact'
      ? { ...valid.payload, installArtifactIdentity: `sha256:${'0'.repeat(64)}` }
      : {
          ...valid.payload,
          tarballCache: {
            ...valid.payload.tarballCache,
            files:
              fault === 'missing-replay-cache'
                ? []
                : valid.payload.tarballCache.files.map((file) => ({
                    ...file,
                    content: btoa('corrupted replay bytes'),
                  })),
          },
        };
  const tar = serializeDepSnapshotTar(payload);
  const snapshotId = `sha256:${createHash('sha256').update(tar).digest('hex')}`;
  expect(snapshotId).not.toBe(valid.snapshotId);
  expect(parseDepSnapshot(JSON.stringify(decodeDepSnapshotTar(tar))).packageJsonText).toBe(
    valid.payload.packageJsonText,
  );
  return {
    contentEncoding: 'gzip',
    archive: new Uint8Array(gzipSync(tar)),
    snapshotId,
    installArtifactIdentity: payload.installArtifactIdentity,
    payload,
    descriptor: { ...valid.descriptor, snapshotId, assetUrl: `https://host.test/${fault}.tar.gz` },
  };
}

beforeAll(async () => {
  valid = await produceLightningSnapshot();
  cacheApplication = await produceLightningSnapshot('1.0.1');
  frozenApplication = await produceLightningSnapshot('1.0.1', 'frozen');
  expect(cacheApplication.payload.lockfile).not.toBe(valid.payload.lockfile);
  invalid = {
    'corrupt-replay-cache': invalidArtifact('corrupt-replay-cache'),
    'missing-replay-cache': invalidArtifact('missing-replay-cache'),
    'incompatible-install-artifact': invalidArtifact('incompatible-install-artifact'),
  };
}, 30_000);
afterEach(() => {
  vi.unstubAllGlobals();
  resetSyncMirror();
});

/** Real memory owner graph; persistence faults belong to the separate OPFS carrier. */
async function createOwner(fs: MemoryFsSync, network: ReturnType<typeof installSnapshotNetwork>) {
  const composition = createOwnerVfsAuthorityComposition(fs, { initialRoots: ['/', '/.rifty'] });
  const vfs = new SyncMirrorVfs();
  setSyncMirror(composition.authority, { async: vfs });
  const packages = createOwnerPackageState({
    vfs,
    fsSync: composition.authority,
    installStampClaims: composition.installStampClaims,
    flush: () => {
      if (fs instanceof CacheAccessFs && fs.armed) fs.flushes.push(fs.payloadWritten);
      return composition.authority.flush();
    },
    nodeWorkerRuntimeEnv: {},
    log: () => {},
    registry: new RegistryClient({ baseUrl: registryUrl, maxRetries: 0, fetch: network.fetch }),
    resolverUrl: () => undefined,
    resolverBundleBaseUrl: () => undefined,
    resolverPin: () => undefined,
  });
  const owner = await createPlaygroundProjectAuthority({
    ...composition,
    persistence: fs instanceof DurableOwnerFs ? 'required' : 'ephemeral',
    now: () => '2026-09-08T00:00:00.000Z',
    createStageId: () => globalThis.crypto.randomUUID(),
    acquisition: {
      ensure: (request) =>
        packages.activateAndEnsure(
          workbenchFirstMaterializationPackageConfig(request, composition.authority),
          request.snapshotAdmission,
        ),
    },
    projectSave: packages,
  });
  return { composition, packages, owner };
}

async function seedWarmOwner(
  artifact: SavedSnapshotFixture,
  fs: MemoryFsSync = new MemoryFsSync(),
) {
  const network = installSnapshotNetwork(valid, artifact);
  const { composition, packages, owner } = await createOwner(fs, network);
  const definition = savedSnapshotDefinition('scratch', valid.descriptor, {
    packageJsonText: valid.payload.packageJsonText,
    source,
  });
  await owner.createScratch({ definition });
  const initial = await owner.openProject(definition);
  expect(initial.acquisition).toMatchObject({
    kind: 'ready',
    provenance: { outcome: 'snapshot', snapshotId: valid.snapshotId },
  });
  const root = initial.projectRoot;
  await initial.close();
  const warm = await owner.openProject(definition);
  expect(warm.acquisition).toMatchObject({ kind: 'saved' });
  await warm.close();
  expect(network.requests).toEqual([valid.descriptor.assetUrl]);
  expect(decoder.decode(composition.authority.readFileBytesSync(`${root}/package.json`))).toBe(
    valid.payload.packageJsonText,
  );
  const stamp = readInstallStampSync(composition.authority, root);
  expect(stamp !== null && stampTrusted(stamp, 'coi')).toBe(true);
  for (const file of valid.payload.tarballCache.files) {
    expect(
      Buffer.compare(
        composition.authority.readFileBytesSync(`${valid.payload.tarballCache.root}/${file.path}`),
        Uint8Array.from(atob(file.content), (character) => character.charCodeAt(0)),
      ),
    ).toBe(0);
  }
  network.requests.length = 0;
  return { ...composition, fs, owner, packages, network, root };
}

class ReplayCacheBoundaryFs extends DurableOwnerFs {
  cachePath: string | undefined;
  lockPath: string | undefined;
  incomingLock: Uint8Array | undefined;
  cacheQueued = false;
  cacheDurable = false;
  injected = false;
  prematureLockWrites = 0;

  override writeFileSync(path: string, bytes: Uint8Array): void {
    if (path === this.cachePath) this.cacheQueued = true;
    if (
      path === this.lockPath &&
      !this.cacheDurable &&
      this.incomingLock !== undefined &&
      Buffer.compare(bytes, this.incomingLock) === 0
    )
      this.prematureLockWrites += 1;
    super.writeFileSync(path, bytes);
  }

  override async flush() {
    if (this.cacheQueued && !this.injected) {
      this.injected = true;
      throw new Error('injected replay cache persistence failure');
    }
    const result = await super.flush();
    if (this.cachePath !== undefined && this.durableSnapshot().files[this.cachePath] !== undefined)
      this.cacheDurable = true;
    return result;
  }
}

/** Records every owner-graph access to the shared replay cache once armed. */
class CacheAccessFs extends DurableOwnerFs {
  armed = false;
  readonly accesses: string[] = [];
  /** Armed package-state flushes, each: was the payload already written? */
  readonly flushes: boolean[] = [];
  payloadWritten = false;
  /** Live project `node_modules/` prefix; catalog backups elsewhere do not count. */
  payloadRoot = '';

  #touch(operation: string, path: string): void {
    const root = valid.payload.tarballCache.root;
    if (this.armed && (path === root || path.startsWith(`${root}/`)))
      this.accesses.push(`${operation} ${path}`);
  }
  override existsSync(path: string): boolean {
    this.#touch('exists', path);
    return super.existsSync(path);
  }
  override statSync(path: string) {
    this.#touch('stat', path);
    return super.statSync(path);
  }
  override readdirSync(path: string) {
    this.#touch('readdir', path);
    return super.readdirSync(path);
  }
  override readFileBytesSync(path: string): Uint8Array {
    this.#touch('read', path);
    return super.readFileBytesSync(path);
  }
  override mkdirSync(path: string, options: { recursive?: boolean }): void {
    this.#touch('mkdir', path);
    super.mkdirSync(path, options);
  }
  override writeFileSync(path: string, bytes: Uint8Array): void {
    this.#touch('write', path);
    if (this.armed && this.payloadRoot !== '' && path.startsWith(this.payloadRoot))
      this.payloadWritten = true;
    super.writeFileSync(path, bytes);
  }

  override rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void {
    this.#touch('rm', path);
    super.rmSync(path, options);
  }
}

function failureReason(failure: unknown): string {
  if (!(failure instanceof Error)) return String(failure);
  return [
    failure.message,
    'snapshotFailures' in failure ? JSON.stringify(failure.snapshotFailures) : '',
    failure.cause === undefined ? '' : failureReason(failure.cause),
  ].join('\n');
}

function expectExactTree(actual: ExactFsTree, expected: ExactFsTree): void {
  expect.soft(actual.directories).toEqual(expected.directories);
  expect.soft(Object.keys(actual.files)).toEqual(Object.keys(expected.files));
  for (const [path, bytes] of Object.entries(expected.files)) {
    const found = actual.files[path];
    expect.soft(found !== undefined, `retained ${path}`).toBe(true);
    if (found !== undefined)
      expect.soft(Buffer.compare(found, bytes), `exact bytes ${path}`).toBe(0);
  }
}

describe('I8 explicit snapshot apply validates the artifact before effects over a warm tree', () => {
  it('a snapshot produced by an older rifty (other identity, older catalog trace) is refused as a snapshot, naming the exit that works', async () => {
    const lock = JSON.parse(valid.payload.lockfile) as {
      rifty: { shadowSubstitutions: { applied: { catalog: { digest: string } }[] } };
    };
    expect(lock.rifty.shadowSubstitutions.applied.length).toBeGreaterThan(0);
    for (const fact of lock.rifty.shadowSubstitutions.applied) fact.catalog.digest = '0'.repeat(64);
    const stale = {
      ...valid.payload,
      installArtifactIdentity: `sha256:${'e'.repeat(64)}`,
      lockfile: JSON.stringify(lock),
    } as DepSnapshot;
    const failure = await prepareDepSnapshotForRuntimeTier(stale, 'coi').then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    // its lock is inside the artifact: deleting a project's package-lock.json changes nothing
    expect(failure).toBe(
      'Dependency snapshot install-artifact identity mismatch: it was produced by another rifty build; produce the snapshot again with this rifty',
    );
  });
  it.each([
    ['version', /unsupported.*archive.*version/i],
    ['root', /archive root must be a string/i],
    ['absolute path', /unsafe archive path/i],
  ] as const)(
    'rejects invalid original nodeModules archive %s in a correctly hashed legacy JSON asset',
    async (field, reason) => {
      const nodeModules =
        field === 'version'
          ? { ...valid.payload.nodeModules, version: 99 }
          : field === 'root'
            ? { ...valid.payload.nodeModules, root: 99 }
            : {
                ...valid.payload.nodeModules,
                files: valid.payload.nodeModules.files.map((file, index) =>
                  index === 0 ? { ...file, path: `/${file.path}` } : file,
                ),
              };
      const payload = { ...valid.payload, nodeModules } as unknown as DepSnapshot;
      const json = new TextEncoder().encode(serializeDepSnapshot(payload));
      const snapshotId = `sha256:${createHash('sha256').update(json).digest('hex')}`;
      const artifact: SavedSnapshotFixture = {
        ...valid,
        payload,
        snapshotId,
        archive: new Uint8Array(gzipSync(json)),
        descriptor: {
          ...valid.descriptor,
          snapshotId,
          assetUrl: 'https://host.test/unsupported-nested-archive.json.gz',
        },
      };
      const h = await seedWarmOwner(artifact);
      const before = snapshotExactFsTree(h.fs);
      const catalogBefore = h.owner.catalogSnapshot();
      let opened: OpenedPlaygroundProject | undefined;
      let failure: unknown;
      try {
        try {
          opened = await h.owner.openProject(
            savedSnapshotDefinition('scratch', artifact.descriptor, {
              packageJsonText: artifact.payload.packageJsonText,
              source,
              application: { mode: 'apply-snapshot', conflict: 'overwrite' },
            }),
          );
        } catch (error) {
          failure = error;
        }
        expect.soft(failure).toBeInstanceOf(Error);
        expect.soft(failureReason(failure)).toMatch(reason);
        expect
          .soft(failureReason(failure))
          .not.toMatch(/snapshot-id-mismatch|package-json-mismatch/);
        expect.soft(opened).toBeUndefined();
        expect.soft(h.network.requests).toEqual([artifact.descriptor.assetUrl]);
        expect.soft(h.owner.catalogSnapshot()).toEqual(catalogBefore);
        expectExactTree(snapshotExactFsTree(h.fs), before);
      } finally {
        await opened?.close();
        await h.owner.close();
        await h.packages.quiesce();
      }
    },
    30_000,
  );
  it('proves replay cache durability before writing the corresponding live lock; failed cache persistence preserves the saved project', async () => {
    const fs = new ReplayCacheBoundaryFs();
    const h = await seedWarmOwner(cacheApplication, fs);
    const cacheFile = cacheApplication.payload.tarballCache.files[0];
    if (cacheFile === undefined) throw new Error('LightningCSS replay file absent');
    const cachePath = `${cacheApplication.payload.tarballCache.root}/${cacheFile.path}`;
    fs.rmSync(cachePath, { force: true });
    await fs.flush();
    const before = fs.durableSnapshot();
    fs.cachePath = cachePath;
    fs.lockPath = `${h.root}/package-lock.json`;
    fs.incomingLock = new TextEncoder().encode(cacheApplication.payload.lockfile);
    let opened: OpenedPlaygroundProject | undefined;
    let failure: unknown;
    try {
      try {
        opened = await h.owner.openProject(
          savedSnapshotDefinition('scratch', cacheApplication.descriptor, {
            packageJsonText: cacheApplication.payload.packageJsonText,
            source,
            application: { mode: 'apply-snapshot', conflict: 'overwrite' },
          }),
        );
      } catch (error) {
        failure = error;
      }
      expect.soft(fs.injected, 'actual cache persistence boundary reached').toBe(true);
      expect
        .soft(fs.prematureLockWrites, 'no live lock write before verified cache persistence')
        .toBe(0);
      expect.soft(failureReason(failure)).toMatch(/replay cache persistence failure/);
      expect.soft(opened).toBeUndefined();
      expect.soft(h.network.requests).toEqual([cacheApplication.descriptor.assetUrl]);
      const withoutCache = (tree: ExactFsTree): ExactFsTree => ({
        directories: tree.directories.filter(
          (path) =>
            path !== cacheApplication.payload.tarballCache.root &&
            !path.startsWith(`${cacheApplication.payload.tarballCache.root}/`),
        ),
        files: Object.fromEntries(
          Object.entries(tree.files).filter(
            ([path]) => !path.startsWith(`${cacheApplication.payload.tarballCache.root}/`),
          ),
        ),
      });
      expectExactTree(withoutCache(fs.liveSnapshot()), withoutCache(before));
      expectExactTree(withoutCache(fs.durableSnapshot()), withoutCache(before));
    } finally {
      await opened?.close();
      await h.owner.close();
      await h.packages.quiesce();
    }
  }, 30_000);
  it('COI owner applies frozen v5 without touching the shared replay cache (ADR-0547)', async () => {
    const fs = new CacheAccessFs();
    const h = await seedWarmOwner(frozenApplication, fs);
    const cacheRoot = valid.payload.tarballCache.root;
    const cacheOnly = (tree: ExactFsTree): ExactFsTree => ({
      directories: tree.directories.filter(
        (path) => path === cacheRoot || path.startsWith(`${cacheRoot}/`),
      ),
      files: Object.fromEntries(
        Object.entries(tree.files).filter(([path]) => path.startsWith(`${cacheRoot}/`)),
      ),
    });
    const cacheBefore = cacheOnly(fs.durableSnapshot());
    expect(Object.keys(cacheBefore.files)).toHaveLength(1);
    let opened: OpenedPlaygroundProject | undefined;
    try {
      fs.payloadRoot = `${h.root}/node_modules/`;
      fs.armed = true;
      opened = await h.owner.openProject(
        savedSnapshotDefinition('scratch', frozenApplication.descriptor, {
          packageJsonText: frozenApplication.payload.packageJsonText,
          source,
          application: { mode: 'apply-snapshot', conflict: 'overwrite' },
        }),
      );
      await h.authority.flush();
      fs.armed = false;
      expect(opened.acquisition).toMatchObject({
        kind: 'ready',
        provenance: { outcome: 'snapshot', snapshotId: frozenApplication.snapshotId },
      });
      expect(fs.accesses, 'no shared replay-cache read, write or removal').toEqual([]);
      expect(fs.flushes[0], 'no replay-cache persistence step before the payload').toBe(true);
      expect(h.network.requests, 'only the selected asset').toEqual([
        frozenApplication.descriptor.assetUrl,
      ]);
      expect(
        JSON.parse(decoder.decode(fs.readFileBytesSync(`${h.root}/package-lock.json`))),
      ).toEqual(coiProjection(frozenApplication.payload.lockfile));
      expectExactTree(cacheOnly(fs.durableSnapshot()), cacheBefore);
    } finally {
      await opened?.close();
      await h.owner.close();
      await h.packages.quiesce();
    }
  }, 30_000);
  it('COI first materialization restores frozen v5 without touching the shared replay cache (ADR-0547)', async () => {
    const fs = new CacheAccessFs();
    const cacheRoot = valid.payload.tarballCache.root;
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.writeFileSync(`${cacheRoot}/unrelated`, new TextEncoder().encode('warm'));
    const network = installSnapshotNetwork(frozenApplication);
    const h = await createOwner(fs, network);
    const definition = savedSnapshotDefinition('scratch', frozenApplication.descriptor, {
      packageJsonText: frozenApplication.payload.packageJsonText,
      source,
    });
    let opened: OpenedPlaygroundProject | undefined;
    try {
      await h.owner.createScratch({ definition });
      const root = '/.rifty/workbench/v2/projects/scratch/tree';
      fs.payloadRoot = `${root}/node_modules/`;
      fs.armed = true;
      opened = await h.owner.openProject(definition);
      expect(opened.projectRoot).toBe(root);
      await h.composition.authority.flush();
      fs.armed = false;
      expect(opened.acquisition).toMatchObject({
        kind: 'ready',
        provenance: { outcome: 'snapshot', snapshotId: frozenApplication.snapshotId },
      });
      expect(fs.accesses, 'no shared replay-cache read, write or removal').toEqual([]);
      expect(fs.flushes[0], 'no replay-cache persistence step before the payload').toBe(true);
      expect(network.requests, 'only the selected asset').toEqual([
        frozenApplication.descriptor.assetUrl,
      ]);
      expect(
        JSON.parse(decoder.decode(fs.readFileBytesSync(`${opened.projectRoot}/package-lock.json`))),
      ).toEqual(coiProjection(frozenApplication.payload.lockfile));
      expect(decoder.decode(fs.readFileBytesSync(`${cacheRoot}/unrelated`))).toBe('warm');
    } finally {
      await opened?.close();
      await h.owner.close();
      await h.packages.quiesce();
    }
  }, 30_000);
  it.each([
    ['corrupt-replay-cache', /replay.*integrity|cache.*integrity/i],
    ['missing-replay-cache', /cache.*(closure|missing)|missing.*cache/i],
    ['incompatible-install-artifact', /install.artifact.*(identity|mismatch|incompatib)/i],
  ] as const)(
    '%s fails despite compatible manifest and valid cached replay bytes',
    async (fault, reason) => {
      const artifact = invalid[fault];
      const h = await seedWarmOwner(artifact);
      const before = snapshotExactFsTree(h.fs);
      const catalogBefore = h.owner.catalogSnapshot();
      let opened: OpenedPlaygroundProject | undefined;
      let failure: unknown;
      try {
        try {
          const definition = savedSnapshotDefinition('scratch', artifact.descriptor, {
            packageJsonText: artifact.payload.packageJsonText,
            source,
            application: { mode: 'apply-snapshot', conflict: 'overwrite' },
          });
          opened = await h.owner.openProject(definition);
        } catch (error) {
          failure = error;
        }
        expect.soft(failure).toBeInstanceOf(Error);
        expect
          .soft(failureReason(failure), 'reject the actual replay/compatibility defect')
          .toMatch(reason);
        expect
          .soft(failureReason(failure))
          .not.toMatch(/snapshot-id-mismatch|package-json-mismatch/);
        expect.soft(opened, 'no deferred registry install or ready session').toBeUndefined();
        expect
          .soft(h.network.requests, 'exactly the selected asset; zero registry fallback')
          .toEqual([artifact.descriptor.assetUrl]);
        expect.soft(h.owner.catalogSnapshot()).toEqual(catalogBefore);
        expectExactTree(snapshotExactFsTree(h.fs), before);
      } finally {
        await opened?.close();
        await h.owner.close();
        await h.packages.quiesce();
      }
    },
    30_000,
  );
});
