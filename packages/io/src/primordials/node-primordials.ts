/**
 * This io copy's one `primordials` object: Node v24.16.0's own `lib/internal/per_context/primordials.js`
 * (`generated/primordials.js`, unedited, ADR-0580) run on a fresh object when io evaluates — before
 * guest code, so a guest's later `Array.prototype.push = …` reaches none of it. Every Node-source
 * module set of io takes this object (`events/bindings.ts`; PR #471's stream core next), and so does
 * rifty's own code on the paths those sets reach (`tools/checks/primordials-only.mjs`).
 */
import nodePrimordials from './generated/primordials.js';

type Bag = Record<string, unknown>;

function build(): Readonly<Bag> {
  const p: Bag = {};
  // The one rifty addition (declared, ADR-0580 portability): an engine without `Symbol.dispose`
  // (Chromium < 125; the ADR-0469 floor is 108) gets Node v20's own rule for it
  // (`lib/internal/util.js` at v20.19.0: `SymbolDispose = Symbol.dispose ?? SymbolFor('nodejs.dispose')`),
  // seeded only where Node's file finds no `Symbol.dispose` to copy: nothing it builds is replaced.
  if ((Symbol as { dispose?: symbol }).dispose === undefined)
    p.SymbolDispose = Symbol.for('nodejs.dispose');
  nodePrimordials(undefined, p);
  return p;
}

type Uncurried<R, A extends unknown[] = unknown[]> = (self: unknown, ...args: A) => R;
/** Node's `SafeMap`/`SafeWeakMap` instances: own frozen method copies, no live lookups. */
export interface SafeMapLike<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): unknown;
  has(key: K): boolean;
  delete(key: K): boolean;
}

/** The members rifty's own code reads (Node's object has ≈ 814; each typed as Node builds it). */
export interface Primordials {
  readonly ArrayPrototypePush: Uncurried<number, unknown[]>;
  readonly ArrayPrototypeSlice: <T>(self: readonly T[], start?: number, end?: number) => T[];
  readonly ArrayPrototypeSort: <T>(self: T[]) => T[];
  readonly Boolean: (value: unknown) => boolean;
  readonly Error: ErrorConstructor;
  readonly FunctionPrototype: object;
  readonly ObjectFreeze: <T>(value: T) => Readonly<T>;
  readonly ObjectGetOwnPropertyDescriptor: (
    value: object,
    key: PropertyKey,
  ) => PropertyDescriptor | undefined;
  readonly ObjectGetPrototypeOf: (value: object) => object | null;
  readonly ObjectKeys: (value: object) => string[];
  readonly ObjectPrototypeIsPrototypeOf: (proto: object, value: unknown) => boolean;
  readonly ReflectApply: (
    fn: (...args: never[]) => unknown,
    self: unknown,
    args: ArrayLike<unknown>,
  ) => unknown;
  readonly ReflectGet: (target: object, key: PropertyKey) => unknown;
  readonly SafeMap: new <K, V>() => SafeMapLike<K, V>;
  readonly SafeWeakMap: new <K extends object, V>() => SafeMapLike<K, V>;
  readonly String: (value: unknown) => string;
  readonly StringPrototypeSlice: Uncurried<string, [start: number, end?: number]>;
  readonly StringPrototypeStartsWith: Uncurried<boolean, [search: string]>;
  readonly Symbol: SymbolConstructor;
  readonly SymbolHasInstance: symbol;
}

/** Node's primordials: null prototype, frozen (by Node's file). */
export const primordials: Primordials & Readonly<Bag> = /* @__PURE__ */ build() as Primordials &
  Readonly<Bag>;
