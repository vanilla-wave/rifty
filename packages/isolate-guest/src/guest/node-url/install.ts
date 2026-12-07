/**
 * ADR-0590: Node's `URL`/`URLSearchParams` as the realm's globals, installed at bundle load right
 * after the shim (the entry's first import): every runtime module that captures `globalThis.URL`
 * at its load (`posix-file-url.ts`, `url.ts`, the resolver) captures these.
 * The ada engine itself starts at the first parse (`ada.ts`), not here.
 */
import { nodeUrl } from './bindings.ts';

nodeUrl.installObjectURLMethods();
for (const [name, value] of [
  ['URL', nodeUrl.URL],
  ['URLSearchParams', nodeUrl.URLSearchParams],
] as const)
  Object.defineProperty(globalThis, name, {
    value,
    writable: true,
    configurable: true,
    enumerable: false,
  });
