/**
 * Node's untransferable mark (`markAsUntransferable`; V8's detach key on an ArrayBuffer). Chromium and
 * bare V8 have no JS-side detach key, so the mark is this realm-global set; every transfer surface
 * rifty wraps reads it (`runtime-js` clone admission, `worker_threads` transfer list, the
 * `ArrayBuffer.prototype.transfer` guard). Realm-global so every bundle copy sees one set. Owner here
 * (lowest layer): the Buffer pool slab carries it.
 */

const KEY = Symbol.for('rifty.io.untransferable.v1');
// Load-time intrinsics: a new slab is marked from guest calls, after guest code may replace them.
const apply = Reflect.apply;
const defineProperty = Object.defineProperty;
const WeakSetCtor = WeakSet;
const weakAdd = WeakSet.prototype.add;
const weakHas = WeakSet.prototype.has;

function realmSet(): WeakSet<object> {
  const realm = globalThis as typeof globalThis & { [KEY]?: WeakSet<object> };
  const existing = realm[KEY];
  if (existing !== undefined) return existing;
  const set = new WeakSetCtor<object>();
  defineProperty(realm, KEY, { __proto__: null, value: set } as PropertyDescriptor);
  return set;
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

/** Tag `object` to be cloned, never transferred. Mirrors Node: ignores non-objects. */
export function markAsUntransferable(object: unknown): void {
  if (isObjectLike(object)) apply(weakAdd, realmSet(), [object]);
}

export function isMarkedAsUntransferable(object: unknown): boolean {
  return isObjectLike(object) && apply(weakHas, realmSet(), [object]) === true;
}

const GUARDED = Symbol.for('rifty.io.untransferable-guard.v1');
type Method = (this: unknown, ...args: unknown[]) => unknown;

/** Replace `owner[key]` keeping its descriptor, `name` and `length`; a method (not constructible). */
function wrap(owner: object | undefined, key: string, guard: (native: Method) => Method): void {
  const descriptor = owner === undefined ? undefined : Object.getOwnPropertyDescriptor(owner, key);
  const native = descriptor?.value as Method | undefined;
  if (owner === undefined || descriptor === undefined || typeof native !== 'function') return;
  const guarded = guard(native);
  const wrapper = {
    [key](this: unknown, ...args: unknown[]): unknown {
      return apply(guarded, this, args);
    },
  }[key] as Method;
  Object.defineProperty(wrapper, 'length', { value: native.length });
  Object.defineProperty(owner, key, { ...descriptor, value: wrapper });
}

/**
 * Node's refusal where V8 would detach a marked buffer: `ArrayBuffer#transfer`/`transferToFixedLength`
 * and the byte streams that transfer a view's buffer (`ReadableByteStreamController#enqueue`,
 * `ReadableStreamBYOBReader#read`, `ReadableStreamBYOBRequest#respondWithNewView`), with V8's
 * TypeError (a rejection for `read`, as Node). Chromium and bare V8 detach natively, past any
 * JS-side mark. Once per realm, before guest code; native otherwise.
 */
export function installTransferGuard(): void {
  const realm = globalThis as typeof globalThis & { [GUARDED]?: true } & Record<string, unknown>;
  if (realm[GUARDED] === true) return;
  defineProperty(realm, GUARDED, { __proto__: null, value: true } as PropertyDescriptor);
  realmSet();
  const TypeErrorCtor = TypeError;
  const PromiseReject = Promise.reject.bind(Promise);
  const isView = ArrayBuffer.isView;
  const typedArrayBuffer = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Uint8Array.prototype) as object,
    'buffer',
  )?.get as Method;
  const dataViewBuffer = Object.getOwnPropertyDescriptor(DataView.prototype, 'buffer')
    ?.get as Method;
  const refusal = (): TypeError =>
    new TypeErrorCtor('ArrayBuffer is not detachable and could not be cloned.');
  /** A non-empty view whose buffer carries the mark (an empty one: the native refuses first). */
  const markedView = (view: unknown): boolean => {
    if (!isView(view) || (view as ArrayBufferView).byteLength === 0) return false;
    let buffer: unknown;
    try {
      buffer = apply(typedArrayBuffer, view, []);
    } catch {
      buffer = apply(dataViewBuffer, view, []);
    }
    return isMarkedAsUntransferable(buffer);
  };
  const proto = (name: string): object | undefined =>
    (realm[name] as { prototype?: object } | undefined)?.prototype;
  for (const key of ['transfer', 'transferToFixedLength']) {
    wrap(
      ArrayBuffer.prototype,
      key,
      (native) =>
        function (this: unknown, ...args: unknown[]) {
          if (isMarkedAsUntransferable(this)) throw refusal();
          return apply(native, this, args);
        },
    );
  }
  for (const [name, key] of [
    ['ReadableByteStreamController', 'enqueue'],
    ['ReadableStreamBYOBRequest', 'respondWithNewView'],
  ] as const) {
    wrap(
      proto(name),
      key,
      (native) =>
        function (this: unknown, ...args: unknown[]) {
          if (markedView(args[0])) throw refusal();
          return apply(native, this, args);
        },
    );
  }
  wrap(
    proto('ReadableStreamBYOBReader'),
    'read',
    (native) =>
      function (this: unknown, ...args: unknown[]) {
        if (markedView(args[0])) return PromiseReject(refusal());
        return apply(native, this, args);
      },
  );
}
