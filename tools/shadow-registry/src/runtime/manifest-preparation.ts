// ADR-0336: the runtime pin is proven for exact Vite 8.0.16 (binding 1.0.3), not for whatever the
// default is; later bindings (1.3.4 = Vite 8.4.1) carry no `@napi-rs/wasm-runtime` dependency.
const PROVEN_VITE_VERSION = '8.0.16';
const RUNTIME_NAME = '@napi-rs/wasm-runtime';
const RUNTIME_OVERRIDE = 'npm:@napi-rs/wasm-runtime@1.1.6';
export function preparePackageManifest(manifest: Record<string, unknown>, version: string): void {
  if (version !== PROVEN_VITE_VERSION) return;
  const supplied = manifest.overrides;
  if (
    supplied !== undefined &&
    (typeof supplied !== 'object' || supplied === null || Array.isArray(supplied))
  ) {
    throw new TypeError('package.json overrides must be an object');
  }
  const overrides = { ...(supplied as Record<string, unknown> | undefined) };
  if (!Object.prototype.hasOwnProperty.call(overrides, RUNTIME_NAME)) {
    Object.defineProperty(overrides, RUNTIME_NAME, {
      value: RUNTIME_OVERRIDE,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  manifest.overrides = overrides;
}
