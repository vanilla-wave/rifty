import { primordials } from '@riftydev/io';

const { ObjectDefineProperty, SymbolAsyncDispose, SymbolDispose } = primordials;

/**
 * Node v20.19.0 `lib/internal/process/pre_execution.js` (`setupSymbolDisposePolyfill`):
 * when the realm lacks `Symbol.dispose` / `Symbol.asyncDispose` (Chromium < 125 / < 127),
 * define them on global `Symbol` with the primordials' seeded symbols and Node's descriptor.
 * Call once before guest modules in realms rifty owns (workers); never in the embedder's page.
 */
export function installSymbolDisposePolyfill(): void {
  if (typeof (Symbol as { dispose?: unknown }).dispose === 'undefined') {
    ObjectDefineProperty(Symbol, 'dispose', {
      __proto__: null,
      value: SymbolDispose,
      writable: false,
      enumerable: false,
      configurable: false,
    } as PropertyDescriptor);
  }
  if (typeof (Symbol as { asyncDispose?: unknown }).asyncDispose === 'undefined') {
    ObjectDefineProperty(Symbol, 'asyncDispose', {
      __proto__: null,
      value: SymbolAsyncDispose,
      writable: false,
      enumerable: false,
      configurable: false,
    } as PropertyDescriptor);
  }
}
