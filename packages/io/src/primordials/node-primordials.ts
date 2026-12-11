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
  // Declared floor seeds (ADR-0580 portability, ADR-0469 Chromium 108 floor): engines lacking
  // `Symbol.dispose` / `Symbol.asyncDispose` (Chromium < 125) or `Promise.withResolvers` (< 119)
  // get Node v20's symbol rule (`lib/internal/util.js` at v20.19.0: `Symbol.for('nodejs.dispose')`
  // / `Symbol.for('nodejs.asyncDispose')`) and an ES2022 `Promise` wrapper over the load-time
  // intrinsic. Seeded only when absent as an own property, so engines that have them keep Node's
  // exact values, descriptors, and key order.
  if (!Object.hasOwn(Symbol, 'dispose')) p.SymbolDispose = Symbol.for('nodejs.dispose');
  if (!Object.hasOwn(Symbol, 'asyncDispose'))
    p.SymbolAsyncDispose = Symbol.for('nodejs.asyncDispose');
  if (!Object.hasOwn(Promise, 'withResolvers')) {
    const NativePromise = Promise;
    p.PromiseWithResolvers = function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new NativePromise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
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
  readonly JSONStringify: (value: unknown) => string;
  readonly MathTrunc: (n: number) => number;
  readonly Number: (value: unknown) => number;
  readonly NumberIsInteger: (n: number) => boolean;
  readonly ObjectDefineProperty: <T extends object>(
    target: T,
    key: PropertyKey,
    descriptor: PropertyDescriptor,
  ) => T;
  readonly ObjectFreeze: <T>(value: T) => Readonly<T>;
  readonly ObjectGetOwnPropertyDescriptor: (
    value: object,
    key: PropertyKey,
  ) => PropertyDescriptor | undefined;
  readonly ObjectGetPrototypeOf: (value: object) => object | null;
  readonly ObjectIs: (a: unknown, b: unknown) => boolean;
  readonly ObjectKeys: (value: object) => string[];
  readonly ObjectPrototypeIsPrototypeOf: (proto: object, value: unknown) => boolean;
  readonly ReflectApply: (
    fn: (...args: never[]) => unknown,
    self: unknown,
    args: ArrayLike<unknown>,
  ) => unknown;
  readonly Promise: PromiseConstructor;
  readonly PromisePrototypeThen: Uncurried<unknown, [onFulfilled: (value: unknown) => void]>;
  readonly PromiseWithResolvers: <T = unknown>() => {
    promise: Promise<T>;
    resolve: (value: T | PromiseLike<T>) => void;
    reject: (reason?: unknown) => void;
  };
  readonly RangeError: RangeErrorConstructor;
  readonly ReflectConstruct: (
    target: new (...args: never[]) => unknown,
    args: ArrayLike<unknown>,
    newTarget: unknown,
  ) => object;
  readonly ReflectGet: (target: object, key: PropertyKey) => unknown;
  readonly SafeMap: new <K, V>() => SafeMapLike<K, V>;
  readonly SafeWeakMap: new <K extends object, V>() => SafeMapLike<K, V>;
  readonly Set: SetConstructor;
  readonly SetPrototypeForEach: <T>(self: Set<T>, each: (value: T) => void) => void;
  readonly String: (value: unknown) => string;
  readonly StringPrototypeIncludes: Uncurried<boolean, [search: string]>;
  readonly StringPrototypeSlice: Uncurried<string, [start: number, end?: number]>;
  readonly StringPrototypeStartsWith: Uncurried<boolean, [search: string]>;
  readonly StringPrototypeTrim: Uncurried<string, []>;
  readonly Symbol: SymbolConstructor;
  readonly SymbolAsyncDispose: symbol;
  readonly SymbolDispose: symbol;
  readonly SymbolHasInstance: symbol;
  readonly TypeError: TypeErrorConstructor;
}

/** Node's primordials: null prototype, frozen (by Node's file). */
export const primordials: Primordials & Readonly<Bag> = /* @__PURE__ */ build() as Primordials &
  Readonly<Bag>;
