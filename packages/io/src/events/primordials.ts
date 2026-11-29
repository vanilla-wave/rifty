/**
 * Node v24.16.0's `lib/internal/per_context/primordials.js`, for the names a generated Node module
 * set reads: the same renaming (`getNewKey`), copies (`copyPropsRenamed`, `copyPropsRenamedBound`,
 * `copyPrototype`, `copyAccessor`) and `makeSafe`, over only the globals those names start with.
 * Run when the generated set is created (before guest code), so a guest's later
 * `Array.prototype.push = …` does not reach them. `name`/`length` are held to live Node's by
 * `tests/node-events-bindings.test.ts`.
 */
type Bag = Record<PropertyKey, unknown>;
type Fn = (...args: never[]) => unknown;

/**
 * Captured when the set is created (io load; a pure call, so a bundle that never creates the set
 * drops all of it — trap io-treeshake-side-effect).
 */
export const nodePrimordials: (names: readonly string[]) => Readonly<Bag> = /* @__PURE__ */ (() => {
  const ReflectDefineProperty = Reflect.defineProperty;
  const ReflectGetOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
  const ReflectOwnKeys = Reflect.ownKeys;
  const ReflectGetPrototypeOf = Reflect.getPrototypeOf;
  const { apply, bind, call } = Function.prototype;
  const uncurryThis = bind.bind(call) as unknown as (fn: unknown) => Fn;
  const applyBind = bind.bind(apply) as unknown as (fn: unknown, self?: unknown) => Fn;
  const ObjectFreeze = Object.freeze;
  const ObjectSetPrototypeOf = Object.setPrototypeOf;
  const SymbolIterator = Symbol.iterator;

  const varargsMethods = [
    'ArrayOf',
    'ArrayPrototypePush',
    'ArrayPrototypeUnshift',
    'MathHypot',
    'MathMax',
    'MathMin',
    'StringFromCharCode',
    'StringFromCodePoint',
    'StringPrototypeConcat',
    'TypedArrayOf',
  ];

  function getNewKey(key: PropertyKey): string {
    return typeof key === 'symbol'
      ? `Symbol${(key.description as string)[7]?.toUpperCase()}${(key.description as string).slice(8)}`
      : `${String(key)[0]?.toUpperCase()}${String(key).slice(1)}`;
  }

  /** The names being built: Node's loops run over every member, only these are created. */
  let need: ReadonlySet<string> = new Set();

  function copyAccessor(dest: Bag, prefix: string, key: string, desc: PropertyDescriptor): void {
    if (need.has(`${prefix}Get${key}`))
      ReflectDefineProperty(dest, `${prefix}Get${key}`, {
        __proto__: null,
        value: uncurryThis(desc.get),
        enumerable: desc.enumerable,
      } as PropertyDescriptor);
    if (desc.set !== undefined && need.has(`${prefix}Set${key}`)) {
      ReflectDefineProperty(dest, `${prefix}Set${key}`, {
        __proto__: null,
        value: uncurryThis(desc.set),
        enumerable: desc.enumerable,
      } as PropertyDescriptor);
    }
  }

  /** Node's three copy loops: `static` (as is), `bound` (statics bound to `src`), `prototype` (uncurried). */
  function copy(
    src: object,
    dest: Bag,
    prefix: string,
    mode: 'static' | 'bound' | 'prototype',
  ): void {
    for (const key of ReflectOwnKeys(src)) {
      const newKey = getNewKey(key);
      const desc = ReflectGetOwnPropertyDescriptor(src, key) as PropertyDescriptor;
      if ('get' in desc) {
        copyAccessor(dest, prefix, newKey, desc);
        continue;
      }
      const { value } = desc;
      const name = `${prefix}${newKey}`;
      if (!need.has(name) && !need.has(`${name}Apply`)) continue;
      if (typeof value === 'function' && mode === 'bound') desc.value = (value as Fn).bind(src);
      if (typeof value === 'function' && mode === 'prototype') desc.value = uncurryThis(value);
      ReflectDefineProperty(dest, name, { __proto__: null, ...desc } as PropertyDescriptor);
      if (varargsMethods.includes(name) && need.has(`${name}Apply`)) {
        ReflectDefineProperty(dest, `${name}Apply`, {
          __proto__: null,
          value: mode === 'prototype' ? applyBind(value) : applyBind(value, src),
        } as PropertyDescriptor);
      }
    }
  }

  const NAMESPACES = ['Atomics', 'JSON', 'Math', 'Proxy', 'Reflect'];
  const CONSTRUCTORS = [
    'AggregateError',
    'Array',
    'ArrayBuffer',
    'BigInt',
    'BigInt64Array',
    'BigUint64Array',
    'Boolean',
    'DataView',
    'Date',
    'Error',
    'EvalError',
    'FinalizationRegistry',
    'Float32Array',
    'Float64Array',
    'Function',
    'Int16Array',
    'Int32Array',
    'Int8Array',
    'Map',
    'Number',
    'Object',
    'RangeError',
    'ReferenceError',
    'RegExp',
    'Set',
    'String',
    'Symbol',
    'SyntaxError',
    'TypeError',
    'URIError',
    'Uint16Array',
    'Uint32Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'WeakMap',
    'WeakRef',
    'WeakSet',
  ];

  /** Node's `copyProps`. */
  function copyProps(src: object, dest: object): void {
    for (const key of ReflectOwnKeys(src)) {
      if (!ReflectGetOwnPropertyDescriptor(dest, key)) {
        ReflectDefineProperty(dest, key, {
          __proto__: null,
          ...ReflectGetOwnPropertyDescriptor(src, key),
        } as PropertyDescriptor);
      }
    }
  }

  /** Node's `createSafeIterator`. */
  function createSafeIterator(factory: Fn, next: Fn) {
    class SafeIterator {
      _iterator: unknown;
      constructor(iterable: unknown) {
        this._iterator = factory(iterable as never);
      }
      next() {
        return next(this._iterator as never);
      }
      [SymbolIterator]() {
        return this;
      }
    }
    ObjectSetPrototypeOf(SafeIterator.prototype, null);
    ObjectFreeze(SafeIterator.prototype);
    ObjectFreeze(SafeIterator);
    return SafeIterator;
  }

  /** Node's `makeSafe`. */
  function makeSafe<T extends new (...args: never[]) => object>(unsafe: T, safe: T): T {
    if (SymbolIterator in unsafe.prototype) {
      const dummy = new (unsafe as unknown as new () => object)();
      let next: Fn | undefined;
      for (const key of ReflectOwnKeys(unsafe.prototype)) {
        if (!ReflectGetOwnPropertyDescriptor(safe.prototype, key)) {
          const desc = ReflectGetOwnPropertyDescriptor(unsafe.prototype, key) as PropertyDescriptor;
          if (
            typeof desc.value === 'function' &&
            desc.value.length === 0 &&
            SymbolIterator in ((call.call(desc.value, dummy) as object) ?? {})
          ) {
            const createIterator = uncurryThis(desc.value);
            next ??= uncurryThis((createIterator(dummy as never) as { next: Fn }).next);
            const SafeIterator = createSafeIterator(createIterator, next);
            desc.value = function (this: unknown) {
              return new SafeIterator(this);
            };
          }
          ReflectDefineProperty(safe.prototype, key, {
            __proto__: null,
            ...desc,
          } as PropertyDescriptor);
        }
      }
    } else {
      copyProps(unsafe.prototype, safe.prototype);
    }
    copyProps(unsafe, safe);
    ObjectSetPrototypeOf(safe.prototype, null);
    ObjectFreeze(safe.prototype);
    ObjectFreeze(safe);
    return safe;
  }

  const SAFE: Readonly<Record<string, () => unknown>> = {
    SafeMap: () => makeSafe(Map, class SafeMap<K, V> extends Map<K, V> {}),
    SafeSet: () => makeSafe(Set, class SafeSet<V> extends Set<V> {}),
    SafeWeakMap: () =>
      makeSafe(WeakMap, class SafeWeakMap<K extends object, V> extends WeakMap<K, V> {}),
    SafeWeakSet: () => makeSafe(WeakSet, class SafeWeakSet<V extends object> extends WeakSet<V> {}),
    AsyncIteratorPrototype: () =>
      ReflectGetPrototypeOf(
        (ReflectGetPrototypeOf(async function* () {}) as { prototype: object }).prototype,
      ),
  };

  /** The primordials `names` (the generator's `PRIMORDIALS`), each as Node builds it; frozen, null prototype. */
  return function nodePrimordials(names: readonly string[]): Readonly<Bag> {
    const all: Bag = { __proto__: null } as unknown as Bag;
    const g = globalThis as unknown as Bag;
    need = new Set(names);
    const wanted = (prefix: string) => names.some((n) => n.startsWith(prefix));
    for (const name of NAMESPACES) if (wanted(name)) copy(g[name] as object, all, name, 'static');
    for (const name of CONSTRUCTORS) {
      if (!wanted(name)) continue;
      const original = g[name] as { prototype: object } & object;
      all[name] = original;
      copy(original, all, name, 'static');
      copy(original.prototype, all, `${name}Prototype`, 'prototype');
    }
    if (wanted('Promise')) {
      all.Promise = Promise;
      copy(Promise, all, 'Promise', 'bound');
      copy(Promise.prototype, all, 'PromisePrototype', 'prototype');
    }
    // An engine without `Symbol.dispose` (Chromium 108, the ADR-0469 floor): Node v20's own rule for
    // one (`lib/internal/util.js:919` at v20.19.0), `Symbol.dispose || SymbolFor('nodejs.dispose')`.
    if (wanted('SymbolDispose')) all.SymbolDispose ??= Symbol.for('nodejs.dispose');
    const out: Bag = { __proto__: null } as unknown as Bag;
    for (const name of names) {
      const make = SAFE[name];
      const value = make !== undefined ? make() : all[name];
      if (value === undefined) throw new TypeError(`node primordials: no ${name}`);
      out[name] = value;
    }
    return ObjectFreeze(out);
  };
})();
