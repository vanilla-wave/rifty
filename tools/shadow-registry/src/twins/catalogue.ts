import type { TwinCatalogueEntry } from './schema.ts';

/**
 * Shipped load-time redirect catalogue (data only).
 * Ranges are measured bounds against live Node 24.16.0 native packages:
 * - esbuild: >=0.21.5 <0.29.0 (verified 0.21.5 / 0.25.12 / 0.28.1 / 0.28.2)
 * - rollup: ^4.2.0 (4.0.0–4.1.4 lack xxhashBase64Url; 4.1.5–4.1.6 lack parseAsync; verified 4.2.0 / 4.42.0 / 4.64.5 / 4.70.2)
 * - lightningcss: ^1.23.0 (<=1.22.1 lack wasm-node.cjs; verified 1.23.0 / 1.29.3 / 1.32.0 / 1.33.0)
 */
export const TWIN_CATALOGUE: readonly TwinCatalogueEntry[] = Object.freeze([
  Object.freeze({
    packageName: 'esbuild',
    admittedRange: '>=0.21.5 <0.29.0',
    redirects: Object.freeze({
      'lib/main.js': 'lib/main.js',
      'bin/esbuild': 'bin/esbuild',
    }),
    twin: Object.freeze({
      packageName: 'esbuild-wasm',
      version: 'same-as-trigger' as const,
    }),
  }),
  Object.freeze({
    packageName: 'rollup',
    admittedRange: '^4.2.0',
    redirects: Object.freeze({
      'dist/native.js': 'dist/native.js',
    }),
    twin: Object.freeze({
      packageName: '@rollup/wasm-node',
      version: 'same-as-trigger' as const,
    }),
  }),
  Object.freeze({
    packageName: 'lightningcss',
    admittedRange: '^1.23.0',
    redirects: Object.freeze({
      'node/index.js': 'wasm-node.cjs',
      'node/index.mjs': 'wasm-node.mjs',
    }),
    twin: Object.freeze({
      packageName: 'lightningcss-wasm',
      version: 'same-as-trigger' as const,
    }),
  }),
]);
