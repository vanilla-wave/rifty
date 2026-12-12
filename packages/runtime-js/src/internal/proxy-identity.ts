export interface ProxyIdentity {
  isProxy(value: unknown): boolean;
  record(value: object, isProxy: boolean): void;
  /** A guest Proxy's target (`null` once revoked: V8 reads `[[ProxyTarget]]`); else `undefined`. */
  targetOf(value: unknown): object | null | undefined;
  wrap<T extends object>(target: T, handler: ProxyHandler<T>): T;
}

/** Self-contained: the same bootstrap also runs inside a fresh QuickJS realm. */
export function createProxyIdentity(): ProxyIdentity {
  const kinds = new WeakMap<object, boolean>();
  // Weakly: a revoked Proxy kept alive must not keep its target (V8 drops `[[ProxyTarget]]`).
  const targets = new WeakMap<object, WeakRef<object>>();
  const WeakRefCtor = WeakRef;
  const deref = WeakRef.prototype.deref;
  const isArray = Array.isArray;
  const Original = globalThis.Proxy;
  const defineProperty = Object.defineProperty;
  const gopd = Object.getOwnPropertyDescriptor;
  const freeze = Object.freeze;
  const apply = Reflect.apply;
  const construct = Reflect.construct;
  const get = WeakMap.prototype.get;
  const set = WeakMap.prototype.set;
  const record = (value: object, proxy: boolean): void => {
    apply(set, kinds, [value, proxy]);
  };
  const revocable = new Original(Original.revocable, {
    apply(original, self, args) {
      const pair = apply(original, self, args) as { proxy: object; revoke: () => void };
      record(pair.proxy, true);
      apply(set, targets, [pair.proxy, new WeakRefCtor(args[0] as object)]);
      return pair;
    },
  });
  defineProperty(Original, 'revocable', {
    __proto__: null,
    ...gopd(Original, 'revocable'),
    value: revocable,
  } as PropertyDescriptor);
  globalThis.Proxy = new Original(Original, {
    construct(original, args, newTarget) {
      const proxy = construct(original, args, newTarget) as object;
      record(proxy, true);
      apply(set, targets, [proxy, new WeakRefCtor(args[0] as object)]);
      return proxy;
    },
  });
  return freeze({
    isProxy(value: unknown): boolean {
      return (
        ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
        apply(get, kinds, [value]) === true
      );
    },
    record,
    targetOf(value: unknown): object | null | undefined {
      const ref = apply(get, targets, [value]) as WeakRef<object> | undefined;
      if (ref === undefined) return undefined;
      // `IsArray` throws on a revoked Proxy and runs no trap on a live one.
      try {
        isArray(value);
      } catch {
        return null;
      }
      return apply(deref, ref, []) as object;
    },
    wrap<T extends object>(target: T, handler: ProxyHandler<T>): T {
      return new Original(target, handler);
    },
  });
}

const key = Symbol.for('rifty.proxy-identity');
const realm = globalThis as unknown as Record<symbol, ProxyIdentity | undefined>;
const defineProperty = Object.defineProperty;
const NativeProxy = globalThis.Proxy;

/** Infrastructure wrappers represent their target, not a guest-created Proxy. */
export function runtimeProxy<T extends object>(target: T, handler: ProxyHandler<T>): T {
  const identity = realm[key];
  return identity === undefined ? new NativeProxy(target, handler) : identity.wrap(target, handler);
}

export function proxyIdentity(): ProxyIdentity {
  const existing = realm[key];
  if (existing !== undefined) return existing;
  const identity = createProxyIdentity();
  defineProperty(realm, key, { __proto__: null, value: identity } as PropertyDescriptor);
  return identity;
}

/** The realm's identity if bootstrapped; never installs one. */
export function installedProxyIdentity(): ProxyIdentity | undefined {
  return realm[key];
}
