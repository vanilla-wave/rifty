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
  const targets = new WeakMap<object, object>();
  const isArray = Array.isArray;
  const Original = globalThis.Proxy;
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
      apply(set, targets, [pair.proxy, args[0]]);
      return pair;
    },
  });
  Object.defineProperty(Original, 'revocable', {
    ...Object.getOwnPropertyDescriptor(Original, 'revocable'),
    value: revocable,
  });
  globalThis.Proxy = new Original(Original, {
    construct(original, args, newTarget) {
      const proxy = construct(original, args, newTarget) as object;
      record(proxy, true);
      apply(set, targets, [proxy, args[0]]);
      return proxy;
    },
  });
  return Object.freeze({
    isProxy(value: unknown): boolean {
      return (
        ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
        apply(get, kinds, [value]) === true
      );
    },
    record,
    targetOf(value: unknown): object | null | undefined {
      const target = apply(get, targets, [value]) as object | undefined;
      if (target === undefined) return undefined;
      // `IsArray` throws on a revoked Proxy and runs no trap on a live one.
      try {
        isArray(value);
      } catch {
        return null;
      }
      return target;
    },
    wrap<T extends object>(target: T, handler: ProxyHandler<T>): T {
      return new Original(target, handler);
    },
  });
}

const key = Symbol.for('rifty.proxy-identity');
const NativeProxy = globalThis.Proxy;

/** Infrastructure wrappers represent their target, not a guest-created Proxy. */
export function runtimeProxy<T extends object>(target: T, handler: ProxyHandler<T>): T {
  const identity = (globalThis as unknown as Record<symbol, ProxyIdentity | undefined>)[key];
  return identity === undefined ? new NativeProxy(target, handler) : identity.wrap(target, handler);
}

export function proxyIdentity(): ProxyIdentity {
  const realm = globalThis as unknown as Record<symbol, ProxyIdentity | undefined>;
  const existing = realm[key];
  if (existing !== undefined) return existing;
  const identity = createProxyIdentity();
  Object.defineProperty(globalThis, key, { value: identity });
  return identity;
}

/** The realm's identity if bootstrapped; never installs one. */
export function installedProxyIdentity(): ProxyIdentity | undefined {
  return (globalThis as unknown as Record<symbol, ProxyIdentity | undefined>)[key];
}
