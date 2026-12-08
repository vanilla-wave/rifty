import type { TransformSourceHook } from '@riftydev/runtime-js/loader';
import { transform as transformWithHostEsbuild } from 'esbuild';

/**
 * Build the `transformSource` hook for `kind: 'ts-esm'`. The loader is the
 * parity target; the Node-only harness injects workspace esbuild as its real
 * transform boundary. Product runtime activation is proved separately through
 * the registry-owned browser adapter.
 */
export function buildTsTransform(): TransformSourceHook {
  return ({ source, loader }) =>
    transformWithHostEsbuild(source, {
      loader,
      format: 'esm',
      sourcemap: 'inline',
      supported: { decorators: false },
      jsx: loader !== 'ts' ? 'automatic' : undefined,
    }).then((r) => r.code);
}
