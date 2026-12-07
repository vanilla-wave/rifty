/**
 * The lightningcss COI range recipe admits any published twin; its facade `require`s and `import`s
 * `lightningcss-wasm`, which works only through the twin's node entry (sync-initialized
 * `wasm-node.*`; the default entry throws before an async `init()`). The authority is the twin's
 * tarball `package.json` — real ones here (`tools/shadow-registry/src/fixtures/lightningcss-wasm-node-entry/`).
 */
import { readFileSync } from 'node:fs';
import { builtinRecipeById } from '@riftydev/shadow-registry/internal';
import { describe, expect, it } from 'vitest';
import type { ResolvedPin } from '../../installer-walk.ts';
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
  it.each(['1.23.0', '1.33.0'])(
    '%s: node entry gives a file for import and a CommonJS file for require',
    (version) => {
      expect(twin(version)).not.toThrow();
    },
  );

  it('1.22.1: an ESM-only node entry cannot be required — refused by name', () => {
    expect(twin('1.22.1')).toThrow(
      "Not implemented: lightningcss.node-entry (lightningcss-wasm@1.22.1 has no node entry the lightningcss facade can require (exports['.'].node in its package.json))",
    );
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
