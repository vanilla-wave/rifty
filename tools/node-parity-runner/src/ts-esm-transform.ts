import type { TransformSourceHook } from '@riftydev/runtime-js/loader';
import { transformSync as transformWithHostEsbuild } from 'esbuild';

/**
 * Build the `transformSource` hook for `kind: 'ts-esm'`. The loader is the
 * parity target; the Node-only harness injects workspace esbuild as its real
 * transform boundary. Uses `transformSync` (esbuild's internal worker thread) so
 * no `--service --ping` stdout listener is attached to the calling realm (#724).
 * Product runtime activation is proved separately through the registry-owned
 * browser adapter.
 */
export function buildTsTransform(): TransformSourceHook {
  return async ({ source, loader }) =>
    transformWithHostEsbuild(source, {
      loader,
      format: 'esm',
      sourcemap: 'inline',
      supported: { decorators: false },
      jsx: loader !== 'ts' ? 'automatic' : undefined,
    }).code;
}
