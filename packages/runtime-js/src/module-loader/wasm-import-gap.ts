import { NotImplementedError } from '@riftydev/io';
import type { ResolvedModule } from './resolver.ts';

/**
 * Node 24 imports a `.wasm` file as a WebAssembly module (ESM integration); rifty's loader
 * has none, so an `import` of one is this gap, not a parse of its bytes as JavaScript.
 * `require` of one and resolving its URL are untouched (Node: CommonJS compile, a URL).
 */
export function refuseWasmImport(resolved: ResolvedModule): void {
  if (resolved.kind === 'builtin' || !resolved.id.endsWith('.wasm')) return;
  throw new NotImplementedError(
    'module-loader.wasm-import',
    `import of WebAssembly module ${resolved.id}; use WebAssembly.instantiate(fs.readFileSync(path))`,
  );
}
