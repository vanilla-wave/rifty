/**
 * Bare-V8 Web globals the rifty runtime and the corpus need (ADR-0557 §5).
 * Imported first by the guest bundle: runtime modules capture timers and
 * codecs at load. Host work goes through the embedder's
 * `__riftyIsolateHost` functions (`GuestHost`, `../contract.ts`).
 */
import { bridge } from './host-bridge.ts';
import { notImplemented } from './loud.ts';
import { installNavigator } from './navigator.ts';
import { TextDecoder, TextEncoder, bindSharedArrayBuffer } from './node-encoding.ts';
import { jsTransferable } from './node-internal.ts';
import { encodeUtf8 } from './text-codec.ts';

const g = globalThis as unknown as Record<string, unknown>;
export { bridge };

// Captured before guest code, for the work the host schedules in this realm.
const reflectApplyPrimordial = Reflect.apply;
const definePropertyPrimordial = Object.defineProperty;
const definePropertiesPrimordial = Object.defineProperties;
const setPrototypeOfPrimordial = Object.setPrototypeOf;
const ErrorCtorPrimordial = Error;
const ErrorProtoPrimordial = Error.prototype;
const TypeErrorCtorPrimordial = TypeError;
const PromisePrimordial = Promise;
const promiseResolvePrimordial = Promise.resolve;
const promiseThenPrimordial = Promise.prototype.then;
const mapGetPrimordial = Map.prototype.get;
const mapSetPrimordial = Map.prototype.set;
const mapDeletePrimordial = Map.prototype.delete;
const weakMapGetPrimordial = WeakMap.prototype.get;
const weakMapSetPrimordial = WeakMap.prototype.set;
const setHasPrimordial = Set.prototype.has;

// Apply the policy before runtime imports can capture native buffer producers.
const { allowSharedArrayBuffer = true } = bridge;
if (typeof allowSharedArrayBuffer !== 'boolean')
  throw new TypeError('isolate-host guest: allowSharedArrayBuffer must be a boolean');
const wasmBuffers = new WeakSet<object>();
const weakSetAdd = WeakSet.prototype.add;
const weakSetHas = WeakSet.prototype.has;
const abByteLengthPrimordial = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!
  .get!;
let nativeWasmMemoryBuffer: ((this: WebAssembly.Memory) => ArrayBufferLike) | undefined;
/** Whether `v` is an ArrayBuffer backed by a WebAssembly.Memory (non-detachable). */
export const isWasmMemoryBuffer = (v: unknown): boolean =>
  typeof v === 'object' &&
  v !== null &&
  (reflectApplyPrimordial(weakSetHas, wasmBuffers, [v]) as boolean);
/**
 * Brand-checks `WebAssembly.Memory` using the captured native `.buffer` getter before policy
 * wrapping: zero mutation (never detaches the caller's buffer) and never exposes a shared buffer
 * to guest code.
 */
export function wasmMemoryKind(v: unknown): 'none' | 'ordinary' | 'shared' {
  if (nativeWasmMemoryBuffer === undefined) return 'none';
  let buffer: unknown;
  try {
    buffer = reflectApplyPrimordial(nativeWasmMemoryBuffer, v, []);
  } catch {
    return 'none';
  }
  try {
    reflectApplyPrimordial(abByteLengthPrimordial, buffer, []);
    return 'ordinary';
  } catch {
    return 'shared';
  }
}
if (!allowSharedArrayBuffer) {
  // biome-ignore lint/performance/noDelete: runtime feature detection must see the constructor absent.
  delete g.SharedArrayBuffer;
} else if (typeof SharedArrayBuffer === 'function') bindSharedArrayBuffer(SharedArrayBuffer);
const WasmMemory = typeof WebAssembly !== 'undefined' ? WebAssembly.Memory : undefined;
if (typeof WasmMemory === 'function')
  wrapWasmBuffers(WasmMemory.prototype, !allowSharedArrayBuffer);

/** Track every non-detachable Wasm backing ArrayBuffer (for structuredClone transfer validation),
 * and when `denyShared` is set only release native ArrayBuffers. The captured getter tests V8
 * internal slots without asking the guest for a brand, prototype or property. */
function wrapWasmBuffers(prototype: object, denyShared: boolean): void {
  for (const key of ['buffer', 'toFixedLengthBuffer', 'toResizableBuffer']) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (!descriptor) continue;
    const field = key === 'buffer' ? 'get' : 'value';
    const native: (this: WebAssembly.Memory) => ArrayBufferLike = descriptor[field];
    if (key === 'buffer') nativeWasmMemoryBuffer = native;
    // Like the native accessor and methods, this method has a name and no [[Construct]].
    const checked = {
      [native.name](this: WebAssembly.Memory) {
        const buffer: unknown = reflectApplyPrimordial(native, this, []);
        let isAb = false;
        try {
          reflectApplyPrimordial(abByteLengthPrimordial, buffer, []);
          isAb = true;
        } catch {
          if (denyShared)
            throw notImplemented('isolate-host.SharedArrayBuffer', 'disabled for this guest');
        }
        if (isAb) reflectApplyPrimordial(weakSetAdd, wasmBuffers, [buffer as object]);
        return buffer;
      },
    };
    Object.defineProperty(prototype, key, { ...descriptor, [field]: checked[native.name] });
  }
}

/** UTF-8 bytes straight to the host, through the codec's module function, not the guest-visible class. */
export function writeHost(fd: 1 | 2, text: string): void {
  bridge.write(fd, encodeUtf8(text));
}

// Null prototype: reading the descriptor's fields does no lookup the guest can poison.
const OWN_UNDEFINED = { __proto__: null, value: undefined } as PropertyDescriptor;

/**
 * Run `ok`/`err` when `promise` settles. `await` and a live `then` look up the
 * guest's `then`; the captured `then` still resolves the species through
 * `promise.constructor`, so an own `constructor: undefined` (null-prototype
 * descriptor) makes it take the default without a lookup. A throw → `err`.
 */
export function onSettled(
  promise: Promise<unknown>,
  ok: () => void,
  err: (caught: unknown) => void,
): void {
  try {
    definePropertyPrimordial(promise, 'constructor', OWN_UNDEFINED);
    reflectApplyPrimordial(promiseThenPrimordial, promise, [ok, err]);
  } catch (caught) {
    err(caught);
  }
}

let uncaught: (error: unknown) => void = (error) => {
  throw error;
};
/** The runtime's uncaught-exception path for errors thrown by host-scheduled work. */
export function setUncaughtHandler(handler: (error: unknown) => void): void {
  uncaught = handler;
}

function define(name: string, value: unknown): void {
  Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
}

function argType(name: string, expected: string, value: unknown): TypeError {
  return Object.assign(
    new TypeError(`The "${name}" argument must be ${expected}. Received ${typeof value}`),
    { code: 'ERR_INVALID_ARG_TYPE' },
  );
}

// --- DOMException (Node v24.16.0 `internal/per_context/domexception`) ---
interface DomExceptionInternals {
  readonly message: string;
  readonly name: string;
}
const domInternals = new WeakMap<object, DomExceptionInternals>();
const domNameToCode = new Map<string, number>();
const domDisusedNames = new Set(['DOMStringSizeError', 'NoDataAllowedError', 'ValidationError']);

function throwDomInvalidThisError(): never {
  const err = new TypeErrorCtorPrimordial();
  const key = 'ERR_INVALID_THIS';
  definePropertiesPrimordial(err, {
    message: {
      __proto__: null,
      value: 'Value of "this" must be of DOMException',
      enumerable: false,
      writable: true,
      configurable: true,
    } as PropertyDescriptor,
    toString: {
      __proto__: null,
      value(this: { name?: unknown; message?: unknown }) {
        return `${this.name as string} [${key}]: ${this.message as string}`;
      },
      enumerable: false,
      writable: true,
      configurable: true,
    } as PropertyDescriptor,
  });
  (err as unknown as { code: string }).code = key;
  throw err;
}

const getDomInternals = (self: unknown): DomExceptionInternals => {
  const internals =
    (typeof self === 'object' && self !== null) || typeof self === 'function'
      ? (reflectApplyPrimordial(weakMapGetPrimordial, domInternals, [self]) as
          | DomExceptionInternals
          | undefined)
      : undefined;
  if (internals === undefined) throwDomInvalidThisError();
  return internals;
};

export class DOMException {
  declare stack?: string;
  constructor(message = '', options: unknown = 'Error') {
    const self = new ErrorCtorPrimordial();
    setPrototypeOfPrimordial(self, new.target.prototype);
    // Node's constructor marks it cloneable (`transfer_mode_private_symbol = kCloneable`).
    jsTransferable.markTransferMode(self, true, false);
    if (options && typeof options === 'object') {
      const { name } = options as { name?: unknown };
      reflectApplyPrimordial(weakMapSetPrimordial, domInternals, [
        self,
        { message: `${message}`, name: `${name as string}` },
      ]);
      if ('cause' in options) {
        definePropertyPrimordial(self, 'cause', {
          __proto__: null,
          value: (options as { cause?: unknown }).cause,
          configurable: true,
          writable: true,
          enumerable: false,
        } as PropertyDescriptor);
      }
    } else {
      reflectApplyPrimordial(weakMapSetPrimordial, domInternals, [
        self,
        { message: `${message}`, name: `${options as string}` },
      ]);
    }
    // biome-ignore lint/correctness/noConstructorReturn: Node's return-override keeps `[[ErrorData]]` and `Object.getPrototypeOf(DOMException) === Function.prototype`.
    return self as unknown as DOMException;
  }
  // Node's serialization steps (`per_context/domexception.js`), `deserializeInfo` as Node's.
  // Reads internal state, never a shadowed own property.
  [jsTransferable.kClone](): { data: object; deserializeInfo: string } {
    const internals = reflectApplyPrimordial(weakMapGetPrimordial, domInternals, [
      this,
    ]) as DomExceptionInternals;
    return {
      data: { message: internals.message, name: internals.name, stack: this.stack },
      deserializeInfo: 'internal/worker/clone_dom_exception:DOMException',
    };
  }
  [jsTransferable.kDeserialize](data: { message: string; name: string; stack: string }): void {
    reflectApplyPrimordial(weakMapSetPrimordial, domInternals, [
      this,
      { message: data.message, name: data.name },
    ]);
    this.stack = data.stack;
  }
  get name(): string {
    return getDomInternals(this).name;
  }
  get message(): string {
    return getDomInternals(this).message;
  }
  get code(): number {
    const { name } = getDomInternals(this);
    if (reflectApplyPrimordial(setHasPrimordial, domDisusedNames, [name]) as boolean) return 0;
    const code = reflectApplyPrimordial(mapGetPrimordial, domNameToCode, [name]) as
      | number
      | undefined;
    return code === undefined ? 0 : code;
  }
}
const DOMExceptionPrototype = DOMException.prototype;
setPrototypeOfPrimordial(DOMExceptionPrototype, ErrorProtoPrimordial);
definePropertiesPrimordial(DOMExceptionPrototype, {
  [Symbol.toStringTag]: {
    __proto__: null,
    configurable: true,
    value: 'DOMException',
  } as PropertyDescriptor,
  name: { __proto__: null, enumerable: true, configurable: true } as PropertyDescriptor,
  message: { __proto__: null, enumerable: true, configurable: true } as PropertyDescriptor,
  code: { __proto__: null, enumerable: true, configurable: true } as PropertyDescriptor,
});
for (const [name, codeName, value] of [
  ['IndexSizeError', 'INDEX_SIZE_ERR', 1],
  ['DOMStringSizeError', 'DOMSTRING_SIZE_ERR', 2],
  ['HierarchyRequestError', 'HIERARCHY_REQUEST_ERR', 3],
  ['WrongDocumentError', 'WRONG_DOCUMENT_ERR', 4],
  ['InvalidCharacterError', 'INVALID_CHARACTER_ERR', 5],
  ['NoDataAllowedError', 'NO_DATA_ALLOWED_ERR', 6],
  ['NoModificationAllowedError', 'NO_MODIFICATION_ALLOWED_ERR', 7],
  ['NotFoundError', 'NOT_FOUND_ERR', 8],
  ['NotSupportedError', 'NOT_SUPPORTED_ERR', 9],
  ['InUseAttributeError', 'INUSE_ATTRIBUTE_ERR', 10],
  ['InvalidStateError', 'INVALID_STATE_ERR', 11],
  ['SyntaxError', 'SYNTAX_ERR', 12],
  ['InvalidModificationError', 'INVALID_MODIFICATION_ERR', 13],
  ['NamespaceError', 'NAMESPACE_ERR', 14],
  ['InvalidAccessError', 'INVALID_ACCESS_ERR', 15],
  ['ValidationError', 'VALIDATION_ERR', 16],
  ['TypeMismatchError', 'TYPE_MISMATCH_ERR', 17],
  ['SecurityError', 'SECURITY_ERR', 18],
  ['NetworkError', 'NETWORK_ERR', 19],
  ['AbortError', 'ABORT_ERR', 20],
  ['URLMismatchError', 'URL_MISMATCH_ERR', 21],
  ['QuotaExceededError', 'QUOTA_EXCEEDED_ERR', 22],
  ['TimeoutError', 'TIMEOUT_ERR', 23],
  ['InvalidNodeTypeError', 'INVALID_NODE_TYPE_ERR', 24],
  ['DataCloneError', 'DATA_CLONE_ERR', 25],
] as const) {
  const desc: PropertyDescriptor = {
    __proto__: null,
    enumerable: true,
    value,
  } as PropertyDescriptor;
  definePropertyPrimordial(DOMException, codeName, desc);
  definePropertyPrimordial(DOMExceptionPrototype, codeName, desc);
  reflectApplyPrimordial(mapSetPrimordial, domNameToCode, [name, value]);
}
define('DOMException', DOMException);

// --- base64 (forgiving-base64, HTML) ---
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const invalidCharacter = (): DOMException =>
  new DOMException('Invalid character', 'InvalidCharacterError');
function missing(name: string): TypeError {
  return Object.assign(new TypeError(`The "${name}" argument must be specified`), {
    code: 'ERR_MISSING_ARGS',
  });
}
define('atob', function atob(...args: unknown[]): string {
  if (args.length === 0) throw missing('input');
  let s = String(args[0]).replace(/[\t\n\f\r ]/g, '');
  if (s.length % 4 === 0) s = s.replace(/={1,2}$/, '');
  if (s.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(s)) throw invalidCharacter();
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const ch of s) {
    buffer = (buffer << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
});
define('btoa', function btoa(...args: unknown[]): string {
  if (args.length === 0) throw missing('input');
  const s = String(args[0]);
  let out = '';
  for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i);
    const b = i + 1 < s.length ? s.charCodeAt(i + 1) : -1;
    const c = i + 2 < s.length ? s.charCodeAt(i + 2) : -1;
    if (a > 0xff || b > 0xff || c > 0xff) throw invalidCharacter();
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b < 0 ? 0 : b >> 4)];
    out += b < 0 ? '=' : B64[((b & 15) << 2) | (c < 0 ? 0 : c >> 6)];
    out += c < 0 ? '=' : B64[c & 63];
  }
  return out;
});

define('TextEncoder', TextEncoder);
define('TextDecoder', TextDecoder);
// The inject rebinds the runtime's bare `TextDecoder`/`TextEncoder` to these (as `DOMException`).
export { TextDecoder, TextEncoder };

// --- EventTarget, Event, CustomEvent, AbortController, AbortSignal (ADR-0579) ---
// Node's, created with the runtime (their sources need its timers, inspect, process) and bound
// here before guest code; the inject rebinds the bundle's bare references (the kernel's
// `new AbortController()`, read at call time) to these, so no bundle symbol is named like Node's
// classes and esbuild keeps their names (`AbortController.name`, `Class constructor …`).
let boundEventTarget: unknown;
let boundEvent: unknown;
let boundCustomEvent: unknown;
let boundAbortController: unknown;
let boundAbortSignal: unknown;
/** Installs the five as globals (data properties, as Node's). */
export function bindEventClasses(classes: {
  readonly EventTarget: unknown;
  readonly Event: unknown;
  readonly CustomEvent: unknown;
  readonly AbortController: unknown;
  readonly AbortSignal: unknown;
}): void {
  boundEventTarget = classes.EventTarget;
  boundEvent = classes.Event;
  boundCustomEvent = classes.CustomEvent;
  boundAbortController = classes.AbortController;
  boundAbortSignal = classes.AbortSignal;
  define('EventTarget', boundEventTarget);
  define('Event', boundEvent);
  define('CustomEvent', boundCustomEvent);
  define('AbortController', boundAbortController);
  define('AbortSignal', boundAbortSignal);
}
export {
  boundAbortController as AbortController,
  boundAbortSignal as AbortSignal,
  boundCustomEvent as CustomEvent,
  boundEvent as Event,
  boundEventTarget as EventTarget,
};

// --- task scheduling ---
/** The guest's `queueMicrotask`, also Node's `internal/process/task_queues` one for the generated Node sources. */
export function queueMicrotask(callback: unknown): void {
  if (typeof callback !== 'function') throw argType('callback', 'of type function', callback);
  const run = (): void => {
    try {
      (callback as () => void)();
    } catch (error) {
      uncaught(error);
    }
  };
  onSettled(
    reflectApplyPrimordial(promiseResolvePrimordial, PromisePrimordial, []) as Promise<void>,
    run,
    uncaught,
  );
}
define('queueMicrotask', queueMicrotask);

/** A host-scheduled timer; expiry runs `_onTimeout`. Not `Timeout`: that name is the runtime's guest-visible handle. */
class HostTimer {
  constructor(
    readonly fn: (...args: unknown[]) => void,
    readonly args: readonly unknown[],
    readonly repeat: boolean,
  ) {}
  _onTimeout(): void {
    const fn = this.fn;
    fn(...this.args);
  }
}
const timers = new Map<number, HostTimer>();
let nextTimerId = 1;
const MAX_TIMER_MS = 2 ** 31 - 1;
function startTimer(repeat: boolean, fn: unknown, ms: unknown, args: unknown[]): number {
  if (typeof fn !== 'function') throw argType('callback', 'of type function', fn);
  // Node's `after *= 1`: a BigInt or Symbol delay throws, as there — before
  // anything is recorded, so a refused timer leaves no entry behind.
  const delay = (ms as number) * 1;
  const id = nextTimerId++;
  reflectApplyPrimordial(mapSetPrimordial, timers, [
    id,
    new HostTimer(fn as HostTimer['fn'], args, repeat),
  ]);
  // Node's `Timeout`: a delay outside 1..2^31-1 (or NaN) runs after 1 ms. Its
  // `Timeout*Warning` is rifty's gap (`backlog/runtime-js/timeout-delay-warnings`).
  bridge.timerStart(id, delay >= 1 && delay <= MAX_TIMER_MS ? delay : 1, repeat);
  return id;
}
function clearTimer(id: unknown): void {
  const key = Number(id);
  if (reflectApplyPrimordial(mapDeletePrimordial, timers, [key])) bridge.timerClear(key);
}
define('setTimeout', (fn: unknown, ms?: unknown, ...args: unknown[]) =>
  startTimer(false, fn, ms, args),
);
define('setInterval', (fn: unknown, ms?: unknown, ...args: unknown[]) =>
  startTimer(true, fn, ms, args),
);
define('clearTimeout', clearTimer);
define('clearInterval', clearTimer);
// The host's next turn, for the runtime's `setImmediate` to drive its queue (runtime-js
// timers.ts); the runtime installs its own `setImmediate` over this one.
define('setImmediate', (fn: unknown, ...args: unknown[]) => {
  if (typeof fn !== 'function') throw argType('callback', 'of type function', fn);
  const id = nextTimerId++;
  reflectApplyPrimordial(mapSetPrimordial, timers, [
    id,
    new HostTimer(fn as HostTimer['fn'], args, false),
  ]);
  bridge.timerStart(id, 0, false);
  return id;
});
define('clearImmediate', clearTimer);

/** Host timer expiry → the guest callback; a throw takes the uncaught path. */
export function fireTimer(id: number): void {
  const entry = reflectApplyPrimordial(mapGetPrimordial, timers, [id]) as HostTimer | undefined;
  if (entry === undefined) return;
  if (!entry.repeat) reflectApplyPrimordial(mapDeletePrimordial, timers, [id]);
  try {
    // `HostTimer` never reaches guest code (timers hand out ids), so its prototype is the host's.
    entry._onTimeout();
  } catch (error) {
    uncaught(error);
  }
}

// --- performance, crypto ---
const loud = (feature: string) =>
  function notAvailable(): never {
    throw notImplemented(
      `isolate-host.${feature}`,
      'not available in the rifty isolate host, ADR-0557',
    );
  };
const performance: Record<string, unknown> = {
  now: () => bridge.now(),
  timeOrigin: bridge.timeOrigin,
  toJSON: () => ({ timeOrigin: bridge.timeOrigin }),
};
for (const member of [
  'mark',
  'measure',
  'getEntries',
  'getEntriesByName',
  'getEntriesByType',
  'clearMarks',
  'clearMeasures',
  'eventLoopUtilization',
  'timerify',
]) {
  performance[member] = loud(`performance.${member}`);
}
define('performance', performance);

const INTEGER_VIEWS = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  BigInt64Array,
  BigUint64Array,
];
const crypto = {
  getRandomValues<T extends ArrayBufferView>(view: T): T {
    if (!INTEGER_VIEWS.some((Ctor) => view instanceof Ctor)) {
      throw new DOMException(
        'The data argument must be an integer-type TypedArray',
        'TypeMismatchError',
      );
    }
    if (view.byteLength > 65536) {
      throw new DOMException(
        `The ArrayBufferView's byte length (${view.byteLength}) exceeds the number of bytes of entropy available via this API (65536)`,
        'QuotaExceededError',
      );
    }
    new Uint8Array(view.buffer, view.byteOffset, view.byteLength).set(
      bridge.random(view.byteLength),
    );
    return view;
  },
  randomUUID(): string {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = ((b[6] as number) & 0x0f) | 0x40;
    b[8] = ((b[8] as number) & 0x3f) | 0x80;
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  },
};
define('crypto', crypto);
/** The shim's own `randomUUID`, whatever the guest does to `crypto` (Node's `internal/crypto/random`). */
export const guestRandomUUID = (): string => crypto.randomUUID();

/**
 * Node globals this host does not provide (ADR-0557 §5, closed list). Installed
 * after the runtime loaded — its module-load feature detection must still see
 * them absent — and before guest code, which then gets a loud, named throw.
 */
export const CEILING_GLOBALS = [
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'TextDecoderStream',
  'TextEncoderStream',
  'CompressionStream',
  'DecompressionStream',
  'Request',
  'Response',
  'Headers',
  'FormData',
  'WebSocket',
  'MessageChannel',
  'MessagePort',
  'BroadcastChannel',
  // Node 24 globals the corpus does not need (live list: tests/parity.test.ts).
  'ReadableStreamDefaultReader',
  'ReadableStreamBYOBReader',
  'ReadableStreamBYOBRequest',
  'ReadableByteStreamController',
  'ReadableStreamDefaultController',
  'TransformStreamDefaultController',
  'WritableStreamDefaultWriter',
  'WritableStreamDefaultController',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'CloseEvent',
  'MessageEvent',
  'URLPattern',
  'Crypto',
  'CryptoKey',
  'SubtleCrypto',
  'Performance',
  'PerformanceEntry',
  'PerformanceMark',
  'PerformanceMeasure',
  'PerformanceObserver',
  'PerformanceObserverEntryList',
  'PerformanceResourceTiming',
] as const;

/** A promise-returning ceiling: rejects with the gap, as Node's async APIs reject. */
function rejectLoud(feature: string): Promise<never> {
  try {
    return loud(feature)();
  } catch (error) {
    return Promise.reject(error);
  }
}

export function installCeilingGlobals(): void {
  for (const name of CEILING_GLOBALS) {
    const thrower = loud(name);
    Object.defineProperty(thrower, 'name', { value: name });
    define(name, thrower);
  }
  Object.defineProperty(crypto, 'subtle', { get: loud('crypto.subtle'), configurable: true });
  // Not a ceiling (Node's shape, guest values); installed here so the runtime's
  // load-time detection still sees no `navigator`, as before.
  installNavigator();
  Object.defineProperty(performance, 'nodeTiming', {
    get: loud('performance.nodeTiming'),
    configurable: true,
  });
  // Node's own methods (enumerable, no `prototype`), rejecting as Node's do on a bad source.
  const streaming = {
    compileStreaming(_source: unknown): Promise<never> {
      return rejectLoud('WebAssembly.compileStreaming');
    },
    instantiateStreaming(_source: unknown): Promise<never> {
      return rejectLoud('WebAssembly.instantiateStreaming');
    },
  };
  if (typeof WebAssembly !== 'undefined') {
    for (const [name, value] of Object.entries(streaming))
      Object.defineProperty(WebAssembly, name, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
  }
  define('fetch', function fetch(): Promise<never> {
    return rejectLoud('fetch');
  });
}
