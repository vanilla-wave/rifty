/**
 * The realm's one `primordials` object: Node v24.16.0's own `lib/internal/per_context/primordials.js`
 * (`generated/primordials.js`, unedited, ADR-0580) run on a fresh object when io evaluates — before
 * guest code, so a guest's later `Array.prototype.push = …` reaches none of it. Every Node-source
 * module set of io takes this object (`events/bindings.ts`; PR #471's stream core next), and so does
 * rifty's own code on the paths those sets reach (`tools/checks/primordials-only.mjs`).
 */
import nodePrimordials from './generated/primordials.js';

type Bag = Record<string, unknown>;

/**
 * Realm-wide (ADR-0581 §3's mechanism): the first io copy in a realm builds the object and publishes
 * it in a non-enumerable, non-writable, non-configurable `Symbol.for` slot on `globalThis`; a later
 * copy (a second bundle in the same realm: the production Workbench's kernel-worker realm, PR #482
 * review round 2) takes it, so it never builds its own from intrinsics a guest may have replaced.
 */
const SLOT = 'rifty.io.primordials.v1';

function build(): Readonly<Bag> {
  const slot = Symbol.for(SLOT);
  const published: unknown = Reflect.get(globalThis, slot);
  if (typeof published === 'object' && published !== null) return published as Readonly<Bag>;
  const p: Bag = {};
  // The one rifty addition (declared, ADR-0580 portability): an engine without `Symbol.dispose`
  // (Chromium < 125; the ADR-0469 floor is 108) gets Node v20's own rule for it
  // (`lib/internal/util.js` at v20.19.0: `SymbolDispose = Symbol.dispose ?? SymbolFor('nodejs.dispose')`),
  // seeded only where Node's file finds no `Symbol.dispose` to copy: nothing it builds is replaced.
  if ((Symbol as { dispose?: symbol }).dispose === undefined)
    p.SymbolDispose = Symbol.for('nodejs.dispose');
  nodePrimordials(undefined, p);
  Reflect.defineProperty(globalThis, slot, {
    value: p,
    configurable: false,
    enumerable: false,
    writable: false,
  });
  return p;
}

type Uncurried<R, A extends unknown[] = unknown[]> = (self: unknown, ...args: A) => R;
/** Node's `SafeMap`/`SafeWeakMap`/`SafeWeakSet` instances: own frozen method copies, no live lookups. */
export interface SafeMapLike<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): unknown;
  has(key: K): boolean;
  delete(key: K): boolean;
}
export interface SafeWeakSetLike {
  has(value: object): boolean;
  add(value: object): unknown;
  delete(value: object): boolean;
}

/** The members rifty's own code reads (Node's object has ≈ 814; each typed as Node builds it). */
export interface Primordials {
  readonly ArrayIsArray: (value: unknown) => value is unknown[];
  readonly ArrayPrototypeJoin: Uncurried<string, [separator: string]>;
  readonly ArrayPrototypePush: Uncurried<number, unknown[]>;
  readonly ArrayPrototypeSlice: <T>(self: readonly T[], start?: number, end?: number) => T[];
  readonly ArrayPrototypeSort: <T>(self: T[]) => T[];
  readonly DatePrototype: object;
  readonly DatePrototypeToISOString: Uncurried<string>;
  readonly Error: ErrorConstructor;
  readonly ErrorPrototype: object;
  readonly MapPrototype: object;
  readonly MapPrototypeForEach: (
    self: unknown,
    callback: (value: unknown, key: unknown) => void,
  ) => void;
  readonly MapPrototypeGetSize: Uncurried<number>;
  readonly MathMin: (...values: number[]) => number;
  readonly NumberPOSITIVE_INFINITY: number;
  readonly NumberPrototypeToString: Uncurried<string, [radix?: number]>;
  readonly ObjectFreeze: <T>(value: T) => Readonly<T>;
  readonly ObjectGetOwnPropertyDescriptor: (
    value: object,
    key: PropertyKey,
  ) => PropertyDescriptor | undefined;
  readonly ObjectGetOwnPropertySymbols: (value: object) => symbol[];
  readonly ObjectGetPrototypeOf: (value: object) => object | null;
  readonly ObjectIs: (a: unknown, b: unknown) => boolean;
  readonly ObjectKeys: (value: object) => string[];
  readonly ObjectPrototypeIsPrototypeOf: (proto: object, value: unknown) => boolean;
  readonly ObjectPrototypePropertyIsEnumerable: (value: object, key: PropertyKey) => boolean;
  readonly PromisePrototype: object;
  readonly PromisePrototypeThen: (
    promise: Promise<unknown>,
    onFulfilled?: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>;
  readonly PromiseResolve: (value?: unknown) => Promise<unknown>;
  readonly ReflectApply: (
    fn: (...args: never[]) => unknown,
    self: unknown,
    args: ArrayLike<unknown>,
  ) => unknown;
  readonly ReflectDefineProperty: (
    target: object,
    key: PropertyKey,
    descriptor: PropertyDescriptor,
  ) => boolean;
  readonly ReflectGet: (target: object, key: PropertyKey) => unknown;
  readonly RegExpPrototype: object;
  readonly RegExpPrototypeExec: (re: RegExp, s: string) => RegExpExecArray | null;
  readonly RegExpPrototypeToString: Uncurried<string>;
  readonly SafeMap: new <K, V>() => SafeMapLike<K, V>;
  readonly SafeWeakMap: new <K extends object, V>() => SafeMapLike<K, V>;
  readonly SafeWeakSet: new () => SafeWeakSetLike;
  readonly SetPrototype: object;
  readonly SetPrototypeForEach: (self: unknown, callback: (value: unknown) => void) => void;
  readonly SetPrototypeGetSize: Uncurried<number>;
  readonly String: (value: unknown) => string;
  readonly StringPrototypeCodePointAt: Uncurried<number | undefined, [index: number]>;
  readonly StringPrototypeIncludes: Uncurried<boolean, [search: string]>;
  readonly StringPrototypePadStart: Uncurried<string, [length: number, fill: string]>;
  readonly StringPrototypeReplaceAll: Uncurried<string, [search: string, replace: string]>;
  readonly StringPrototypeSlice: Uncurried<string, [start: number, end?: number]>;
  readonly StringPrototypeSplit: Uncurried<string[], [separator: string, limit?: number]>;
  readonly StringPrototypeStartsWith: Uncurried<boolean, [search: string]>;
  readonly StringPrototypeToUpperCase: Uncurried<string>;
  readonly SymbolFor: (key: string) => symbol;
  readonly Symbol: SymbolConstructor;
  readonly TypeError: TypeErrorConstructor;
  readonly Uint8ArrayPrototype: object;
}

/** Node's primordials of this realm: null prototype, frozen (by Node's file). */
export const primordials: Primordials & Readonly<Bag> = /* @__PURE__ */ build() as Primordials &
  Readonly<Bag>;
