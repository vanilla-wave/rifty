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
  const recipe = builtinRecipeById('rifty.shadow-substitution.lightningcss.wasm.v1', version);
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
    const recipe = builtinRecipeById('rifty.shadow-substitution.lightningcss.wasm.v1', '1.21.6')!;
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
    const recipe = builtinRecipeById('rifty.shadow-substitution.lightningcss.wasm.v1', '1.33.0')!;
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

describe('install: the node-entry check runs on the extracted twin, before any tree write', () => {
  it("real 1.33.0 tarball with 1.21.0's manifest shape, no exports (doctored registry answer): refused by name, nothing written", async () => {
    const files = await extractTarGz(
      readFileSync(
        new URL(
          '../../../../../tools/shadow-registry/src/fixtures/lightningcss-wasm-1.33.0.tgz',
          import.meta.url,
        ),
      ),
    );
    // 1.21.5 and older: no exports, the default entry needs an async init()
    const { exports: _dropped, ...manifest } = JSON.parse(
      new TextDecoder().decode(files['package.json']),
    ) as Record<string, unknown>;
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
    const registry = new RegistryClient({
      baseUrl: 'https://upstream-fixture.test',
      fetch: async (input) => {
        const path = new URL(input).pathname;
        if (path === '/lightningcss-wasm-1.33.0.tgz') return new Response(new Uint8Array(bytes));
        if (path !== '/lightningcss-wasm') throw new Error(`Unexpected registry request ${path}`);
        return Response.json({
          name: 'lightningcss-wasm',
          'dist-tags': { latest: '1.33.0' },
          versions: {
            '1.33.0': {
              ...manifest,
              dist: {
                tarball: 'https://upstream-fixture.test/lightningcss-wasm-1.33.0.tgz',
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
      JSON.stringify({
        name: 'node-entry',
        private: true,
        dependencies: { lightningcss: '1.33.0' },
      }),
    );
    // the outcome as text: a resolved install result (wasm bytes) is too large for a diff
    const outcome = await install({ vfs, cwd: '/project', registry, runtimeTier: 'coi' }).then(
      () => 'installed',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(outcome).toBe(
      "Not implemented: lightningcss.node-entry (lightningcss-wasm@1.33.0 has no node entry the lightningcss facade can import and require (exports['.'].node in its package.json))",
    );
    expect(await vfs.exists('/project/node_modules')).toBe(false);
    expect(await vfs.exists('/project/package-lock.json')).toBe(false);
  });
});
