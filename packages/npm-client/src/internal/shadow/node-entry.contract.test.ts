/**
 * The lightningcss COI range recipe admits any published twin; its facade `require`s and `import`s
 * `lightningcss-wasm`, which works only through the twin's node entry (sync-initialized
 * `wasm-node.*`; the default entry throws before an async `init()`). The authority is the twin's
 * tarball `package.json` — real ones here (`tools/shadow-registry/src/fixtures/lightningcss-wasm-node-entry/`).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { builtinRecipeById } from '@riftydev/shadow-registry/internal';
import { MemoryVfs } from '@riftydev/vfs';
import { describe, expect, it } from 'vitest';
import {
  TAR_TRAILER,
  buildHeader,
  concat,
  gzip,
  padToBlock,
} from '../../_test-fixtures/tar-builder.ts';
import type { ResolvedPin } from '../../installer-walk.ts';
import { install } from '../../installer.ts';
import { RegistryClient } from '../../registry.ts';
import { extractTarGz } from '../../unpacker.ts';
import { assertRegistryShadowNodeEntry, assertRegistryShadowProjection } from './substitution.ts';

interface Fixture {
  readonly packageJson: string;
  readonly files: readonly string[];
}

const RANGE_RECIPE = 'rifty.shadow-substitution.lightningcss.wasm.v1';

const fixture = (version: string): Fixture =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../../tools/shadow-registry/src/fixtures/lightningcss-wasm-node-entry/${version}.json`,
        import.meta.url,
      ),
      'utf8',
    ),
  ) as Fixture;

const twin = (
  version: string,
  packageJson = fixture(version).packageJson,
  extraFiles: readonly string[] = [],
) => {
  const recipe = builtinRecipeById(RANGE_RECIPE, version);
  if (!recipe) throw new Error('lightningcss COI range recipe missing');
  const pin = {
    name: 'lightningcss-wasm',
    version,
    shadow: { acquisition: { kind: 'registry' }, recipe },
  } as unknown as ResolvedPin;
  const files: Record<string, Uint8Array> = {};
  for (const path of [...fixture(version).files, ...extraFiles]) files[path] = new Uint8Array();
  files['package.json'] = new TextEncoder().encode(packageJson);
  return () => assertRegistryShadowNodeEntry(pin, files);
};

describe('lightningcss twin node entry (tarball package.json)', () => {
  it.each(['1.21.6', '1.22.1', '1.23.0', '1.33.0'])(
    '%s: node entry gives a file for import and require (an ESM node entry is required as Node 24 does)',
    (version) => {
      expect(twin(version)).not.toThrow();
    },
  );

  it('1.21.6: napi-wasm not bundled — refused by the dependency projection, not the node entry', () => {
    const recipe = builtinRecipeById(RANGE_RECIPE, '1.21.6')!;
    expect(() =>
      assertRegistryShadowProjection(recipe, JSON.parse(fixture('1.21.6').packageJson)),
    ).toThrow('Not implemented: lightningcss.acquisition');
  });

  it('1.21.0: no exports, no node entry — refused for both load kinds', () => {
    expect(twin('1.21.0')).toThrow(
      'lightningcss-wasm@1.21.0 has no node entry the lightningcss facade can import and require',
    );
  });

  it('a renamed node entry that still yields the files works (capability, not spelling)', () => {
    const manifest = JSON.parse(fixture('1.33.0').packageJson) as Record<string, unknown>;
    manifest.exports = {
      '.': {
        types: './index.d.ts',
        node: { require: './node/main.cjs', default: './node/main.mjs' },
      },
    };
    expect(
      twin('1.33.0', JSON.stringify(manifest), ['node/main.cjs', 'node/main.mjs']),
    ).not.toThrow();
  });

  it('a node entry naming a file the tarball lacks is refused', () => {
    const manifest = JSON.parse(fixture('1.33.0').packageJson) as Record<string, unknown>;
    manifest.exports = { '.': { node: { import: './gone.mjs', require: './wasm-node.cjs' } } };
    expect(twin('1.33.0', JSON.stringify(manifest))).toThrow(/can import \(/);
  });

  it('a twin whose dependency projection drifted (doctored: napi-wasm dropped, a new dependency) is refused', () => {
    const recipe = builtinRecipeById(RANGE_RECIPE, '1.33.0')!;
    const real = JSON.parse(fixture('1.33.0').packageJson) as {
      dependencies: Record<string, string>;
      bundledDependencies: string[];
    };
    expect(assertRegistryShadowProjection(recipe, real).dependencies).toEqual({
      'napi-wasm': '^1.0.1',
    });
    expect(() =>
      assertRegistryShadowProjection(recipe, {
        ...real,
        dependencies: { 'left-pad': '^1.3.0' },
        bundledDependencies: [],
      }),
    ).toThrow(
      'Not implemented: lightningcss.acquisition (shadow recipe rifty.shadow-substitution.lightningcss.wasm.v1 registry dependency projection drifted)',
    );
  });
});

/**
 * Installs `lightningcss@<version>` in COI from the real 1.33.0 tarball bytes with its package.json
 * replaced (a doctored registry answer); the outcome as text: a resolved install result (wasm
 * bytes) is too large for a diff.
 */
async function installDoctoredTwin(
  version: string,
  manifestOf: (real: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ outcome: string; vfs: MemoryVfs }> {
  const files = await extractTarGz(
    readFileSync(
      new URL(
        '../../../../../tools/shadow-registry/src/fixtures/lightningcss-wasm-1.33.0.tgz',
        import.meta.url,
      ),
    ),
  );
  const manifest = manifestOf(
    JSON.parse(new TextDecoder().decode(files['package.json'])) as Record<string, unknown>,
  );
  files['package.json'] = new TextEncoder().encode(JSON.stringify(manifest));
  const bytes = await gzip(
    concat(
      ...Object.entries(files).flatMap(([name, data]) => [
        buildHeader(`package/${name}`, data.length),
        padToBlock(data),
      ]),
      TAR_TRAILER,
    ),
  );
  const tarball = `/lightningcss-wasm-${version}.tgz`;
  const registry = new RegistryClient({
    baseUrl: 'https://upstream-fixture.test',
    fetch: async (input) => {
      const path = new URL(input).pathname;
      if (path === tarball) return new Response(new Uint8Array(bytes));
      if (path !== '/lightningcss-wasm') throw new Error(`Unexpected registry request ${path}`);
      return Response.json({
        name: 'lightningcss-wasm',
        'dist-tags': { latest: version },
        versions: {
          [version]: {
            ...manifest,
            dist: {
              tarball: `https://upstream-fixture.test${tarball}`,
              integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
            },
          },
        },
      });
    },
  });
  const vfs = new MemoryVfs();
  await vfs.mkdir('/project', { recursive: true });
  await vfs.writeFile(
    '/project/package.json',
    JSON.stringify({ name: 'node-entry', private: true, dependencies: { lightningcss: version } }),
  );
  const outcome = await install({ vfs, cwd: '/project', registry, runtimeTier: 'coi' }).then(
    () => 'installed',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  return { outcome, vfs };
}

describe('install: the twin checks run on the extracted twin, before any tree write', () => {
  it("real 1.33.0 tarball with 1.21.0's manifest shape, no exports (doctored registry answer): refused by name, nothing written", async () => {
    // 1.21.5 and older: no exports, the default entry needs an async init()
    const { outcome, vfs } = await installDoctoredTwin(
      '1.33.0',
      ({ exports: _dropped, ...rest }) => rest,
    );
    expect(outcome).toBe(
      "Not implemented: lightningcss.node-entry (lightningcss-wasm@1.33.0 has no node entry the lightningcss facade can import and require (exports['.'].node in its package.json))",
    );
    expect(await vfs.exists('/project/node_modules')).toBe(false);
    expect(await vfs.exists('/project/package-lock.json')).toBe(false);
  });

  // 1.21.7 passes both twin checks, but its node entry lacks bundle, bundleAsync and
  // composeVisitors, which the facade re-exports (fixture `nodeEntryExports`; native 1.21.7 has
  // them; 1.21.8 and later twins do too). The twins rifty runs are the internals shim's proven range, ^1.32.0, gated first.
  it.each([
    ['1.21.7', 'its real package.json', () => JSON.parse(fixture('1.21.7').packageJson)],
    [
      '1.31.1',
      "1.33.0's package.json, version 1.31.1",
      (real: Record<string, unknown>) => ({ ...real, version: '1.31.1' }),
    ],
  ] as const)(
    "lightningcss@%s (%s over 1.33.0's bytes): refused by the proven-range gate, nothing written",
    async (version, _manifest, manifestOf) => {
      const { outcome, vfs } = await installDoctoredTwin(version, manifestOf);
      expect(outcome).toBe(
        `Not implemented: shadow-registry.lightningcss@${version} (internals shim is proven for lightningcss-wasm@^1.32.0 only — see docs/public/compat/incompatible-packages.md)`,
      );
      expect(await vfs.exists('/project/node_modules')).toBe(false);
      expect(await vfs.exists('/project/package-lock.json')).toBe(false);
    },
  );
});
