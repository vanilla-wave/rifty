/**
 * Built-in registry — source of truth for `node:<name>` lookups.
 *
 * Lives in `@riftydev/io` (ADR-0035) so higher layers register their
 * Node-shape exports via a forward import, keeping the layer direction
 * top-down: `@riftydev/runtime-js` calls `loadBuiltin`, `@riftydev/net` calls
 * `registerBuiltin`, both depend on `@riftydev/io`.
 *
 * Process-wide singleton. Re-registering a name discards its cached namespace
 * so the next `loadBuiltin` invokes the new factory.
 */

import { type Primordials, type SafeMapLike, primordials } from './primordials/node-primordials.ts';

export type BuiltinFactory<T = unknown> = () => T;

// Its lookups run on the paths Node's generated `events` reaches (`events/bindings.ts`), after a
// guest may have replaced intrinsics: written against the shared primordials
// (`tools/checks/primordials-only.mjs`), read when called and the cache made on first use, so a
// bundle that only registers keeps no primordials (the SDK document and service-worker entries
// carry neither; every bundle that looks a builtin up already carries node:events).
const P = (): Primordials => primordials;
let cacheMap: SafeMapLike<string, Record<string, unknown>> | undefined;
const cache = (): SafeMapLike<string, Record<string, unknown>> => {
  cacheMap ??= new (P().SafeMap)<string, Record<string, unknown>>();
  return cacheMap;
};
/** Null prototype: `factories.toString` is no factory. */
const factories: Record<string, BuiltinFactory<unknown> | undefined> = {
  __proto__: null,
} as unknown as Record<string, BuiltinFactory<unknown> | undefined>;
const bareName = (specifier: string): string =>
  P().StringPrototypeStartsWith(specifier, 'node:')
    ? P().StringPrototypeSlice(specifier, 5)
    : specifier;
/**
 * A name with a `:` is an embedder's own module (`rifty:host`, ADR-0591), no Node builtin: no list
 * or `isBuiltin` names it, and a user's `node:` specifier does not reach it (`isNodeBuiltinSpecifier`).
 */
const ownModule = (name: string): boolean => P().StringPrototypeIncludes(name, ':');

/**
 * Plug a higher-layer package's Node-shape exports into the loader so user code
 * can `require('node:http')`. Keeping the registry here decouples
 * `@riftydev/runtime-js` from those layers (ADR-0035).
 *
 * Generic over the return type so registration sites keep the concrete module
 * shape and TS catches typos. Storage erases to `BuiltinFactory<unknown>`;
 * `loadBuiltin` returns `Record<string, unknown> | null`, so callers project
 * the namespace at the boundary.
 */
export function registerBuiltin<T>(name: string, factory: BuiltinFactory<T>): void {
  factories[name] = factory as BuiltinFactory<unknown>;
  cache().delete(name);
}

export function isBuiltinSpecifier(specifier: string): boolean {
  return factories[bareName(specifier)] !== undefined;
}

export function loadBuiltin(specifier: string): Record<string, unknown> | null {
  const name = bareName(specifier);
  const cached = cache().get(name);
  if (cached) return cached;
  const factory = factories[name];
  if (!factory) return null;
  const ns = factory() as Record<string, unknown>;
  cache().set(name, ns);
  return ns;
}

/**
 * Fresh factory value, cache untouched (ADR-0458). For io's own reads of a
 * realm-bound entry: `process` follows the active bootstrap, so a cached read
 * inside a same-realm child would pin that child's process realm-wide.
 */
export function readBuiltinUncached(specifier: string): Record<string, unknown> | null {
  const factory = factories[bareName(specifier)];
  return factory ? (factory() as Record<string, unknown>) : null;
}

export function listBuiltins(): string[] {
  const names: string[] = [];
  const keys = P().ObjectKeys(factories);
  for (let i = 0; i < keys.length; i++)
    if (!ownModule(keys[i] as string)) P().ArrayPrototypePush(names, keys[i]);
  return names;
}

/** A Node builtin's specifier (`fs`, `node:fs`): registered, not an embedder's own module. */
export function isNodeBuiltinSpecifier(specifier: string): boolean {
  const name = bareName(specifier);
  return !ownModule(name) && factories[name] !== undefined;
}

/** Loader-local HTTP clients. Host binding only, outside the guest specifier table. */
type HttpBuiltinFactory = (
  readEnv: () => Record<string, string | undefined>,
  overrides?: ReadonlyMap<string, Record<string, unknown>>,
) => (id: string) => Record<string, unknown> | undefined;

export let createHttpBuiltins: HttpBuiltinFactory | undefined;
export function registerHttpBuiltinFactory(factory: HttpBuiltinFactory): void {
  createHttpBuiltins = factory;
}
