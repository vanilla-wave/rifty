/**
 * ADR-0590: Node v24.16.0's `internalBinding('url')` `parse`/`canParse`/`update`/`urlComponents`
 * (src/node_url.cc) over ada.wasm (Node's deps/ada, generated/). The module ships raw-deflated
 * (manager decision B: bundle text is every isolate's cost) and is built at the first call, never at
 * load: its literal exists only from then; a zlib.wasm instance of its own (zlib.wasm's module is
 * compiled once per realm, shared with `node:zlib`, ADR-0573) inflates it and is dropped.
 * Intrinsics captured at load: nothing on the path from `new URL` to the instance is a guest's
 * (`tools/checks/primordials-only.mjs`). Strings cross as UTF-8: in as Node's `Utf8Value` (a lone
 * surrogate → U+FFFD), out as `NewFromUtf8`. Every call takes fresh views (a call may grow memory).
 * An engine that failed — a throw out of a call, a trap, an exhausted wasm space — is dropped whole;
 * the next call starts a new one. Inflate, compile, instantiate or allocation failure: the run ends
 * as `termination: 'memory'` (`exhausted`); a stack overflow is the caller's, thrown as it is.
 */
import { captureZlibWebAssembly, decodeBase64, zlibModule } from '@riftydev/runtime-js/zlib-engine';
import { bridge } from '../host-bridge.ts';
import { decodeUtf8, encodeIntoUtf8 } from '../text-codec.ts';
import { ADA_WASM_BYTES, adaWasmDeflated } from './generated/ada-wasm.js';

interface AdaExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  rifty_alloc(size: number): number;
  rifty_free(ptr: number): void;
  rifty_out_of_memory(): number;
  rifty_href_data(): number;
  rifty_href_size(): number;
  rifty_components(): number;
  rifty_parse(input: number, n: number, base: number, bn: number, hasBase: number): number;
  rifty_can_parse(input: number, n: number, base: number, bn: number, hasBase: number): number;
  rifty_update(href: number, n: number, action: number, value: number, vn: number): number;
}

/** The zlib.wasm exports a raw inflate needs (zlib.h). */
interface ZlibExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  malloc(size: number): number;
  zlibVersion(): number;
  inflateInit2_(strm: number, windowBits: number, version: number, streamSize: number): number;
  inflate(strm: number, flush: number): number;
}

const apply = Reflect.apply;
let InstanceCtor: typeof WebAssembly.Instance | undefined =
  typeof WebAssembly !== 'undefined' ? WebAssembly.Instance : undefined;
let ModuleCtor: typeof WebAssembly.Module | undefined =
  typeof WebAssembly !== 'undefined' ? WebAssembly.Module : undefined;
let instanceExports: ((this: WebAssembly.Instance) => WebAssembly.Exports) | undefined =
  typeof WebAssembly !== 'undefined'
    ? (Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, 'exports')?.get as (
        this: WebAssembly.Instance,
      ) => WebAssembly.Exports)
    : undefined;
let memoryBuffer: ((this: WebAssembly.Memory) => ArrayBuffer) | undefined =
  typeof WebAssembly !== 'undefined'
    ? (Object.getOwnPropertyDescriptor(WebAssembly.Memory.prototype, 'buffer')?.get as (
        this: WebAssembly.Memory,
      ) => ArrayBuffer)
    : undefined;

/** Capture `WebAssembly` intrinsics before guest code (after V8 snapshot restore). */
export function captureAdaWebAssembly(): void {
  captureZlibWebAssembly();
  if (InstanceCtor !== undefined || typeof WebAssembly === 'undefined') return;
  InstanceCtor = WebAssembly.Instance;
  ModuleCtor = WebAssembly.Module;
  instanceExports = Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, 'exports')
    ?.get as (this: WebAssembly.Instance) => WebAssembly.Exports;
  memoryBuffer = Object.getOwnPropertyDescriptor(WebAssembly.Memory.prototype, 'buffer')?.get as (
    this: WebAssembly.Memory,
  ) => ArrayBuffer;
}
const TypedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as Uint8Array;
const typedArraySet = TypedArrayPrototype.set;
const typedArrayLength = Object.getOwnPropertyDescriptor(TypedArrayPrototype, 'length')?.get as (
  this: Uint8Array,
) => number;
const Uint8ArrayCtor = Uint8Array;
const Uint32ArrayCtor = Uint32Array;
const TypeErrorCtor = TypeError;
const RangeErrorCtor = RangeError;
const ErrorCtor = Error;
const defineProperty = Object.defineProperty;
const getPrototypeOf = Object.getPrototypeOf;
const RangeErrorPrototype = RangeError.prototype;
/** V8's text for a stack overflow (the guest's engine is always V8). */
const STACK_OVERFLOW = 'Maximum call stack size exceeded';

/** `bindingUrl.urlComponents`: Node's shared Uint32Array, written by every successful parse/update. */
export const urlComponents = new Uint32ArrayCtor(9);

let engine: AdaExports | undefined;

/** wasm32 z_stream: 14 × u32 (zlib.h order); next_in, avail_in, next_out, avail_out at 0, 1, 3, 4. */
const Z_STREAM_WORDS = 14;
const Z_OK = 0;
const Z_STREAM_END = 1;
const Z_FINISH = 4;

/** ada.wasm's bytes: its raw deflate inflated by a zlib.wasm instance used for this alone. */
function moduleBytes(): Uint8Array<ArrayBuffer> {
  const input = decodeBase64(adaWasmDeflated());
  const n = apply(typedArrayLength, input, []) as number;
  const z = apply(
    instanceExports as (this: WebAssembly.Instance) => WebAssembly.Exports,
    new (InstanceCtor as typeof WebAssembly.Instance)(zlibModule(), {}),
    [],
  ) as unknown as ZlibExports;
  z._initialize();
  const strm = z.malloc(Z_STREAM_WORDS * 4) >>> 0;
  const from = z.malloc(n) >>> 0;
  const to = z.malloc(ADA_WASM_BYTES) >>> 0;
  if (strm === 0 || from === 0 || to === 0) throw new RangeErrorCtor('zlib.wasm: malloc failed');
  const memory = () =>
    apply(memoryBuffer as (this: WebAssembly.Memory) => ArrayBuffer, z.memory, []) as ArrayBuffer;
  apply(typedArraySet, new Uint8ArrayCtor(memory(), from, n), [input]);
  // zalloc/zfree/opaque Z_NULL: zlib's own allocator.
  const fields = () => new Uint32ArrayCtor(memory(), strm, Z_STREAM_WORDS);
  for (let i = 0; i < Z_STREAM_WORDS; i++) fields()[i] = 0;
  if (z.inflateInit2_(strm, -15, z.zlibVersion(), Z_STREAM_WORDS * 4) !== Z_OK)
    throw new ErrorCtor('zlib.wasm: inflateInit2_ failed');
  const set = fields();
  set[0] = from;
  set[1] = n;
  set[3] = to;
  set[4] = ADA_WASM_BYTES;
  if (z.inflate(strm, Z_FINISH) !== Z_STREAM_END || fields()[4] !== 0)
    throw new ErrorCtor('isolate-guest URL engine: ada.wasm did not inflate whole');
  const out = new Uint8ArrayCtor(ADA_WASM_BYTES);
  apply(typedArraySet, out, [new Uint8ArrayCtor(memory(), to, ADA_WASM_BYTES)]);
  return out;
}

/** wasi-libc's abort path prints before it traps: reached only on a defect, never quietly. */
function wasiImport(name: string) {
  return (): never => {
    throw new ErrorCtor(`isolate-guest URL engine: ada.wasm called ${name} (an abort)`);
  };
}

/** Memory outside the heap ran out, or the module could not be built: the run ends as `'memory'`. */
function exhausted(cause: unknown): never {
  engine = undefined;
  bridge.exhausted();
  // An embedder whose `exhausted` returns: the caller sees it; nothing is left installed.
  throw new RangeErrorCtor('isolate-guest URL engine: memory exhausted', { cause });
}

function load(): AdaExports {
  if (engine !== undefined) return engine;
  let x: AdaExports;
  try {
    const module = new (ModuleCtor as typeof WebAssembly.Module)(moduleBytes());
    const instance = new (InstanceCtor as typeof WebAssembly.Instance)(module, {
      wasi_snapshot_preview1: {
        fd_close: wasiImport('fd_close'),
        fd_write: wasiImport('fd_write'),
      },
    });
    x = apply(
      instanceExports as (this: WebAssembly.Instance) => WebAssembly.Exports,
      instance,
      [],
    ) as unknown as AdaExports;
    x._initialize();
  } catch (cause) {
    // A stack overflow is the caller's depth, not memory: thrown as from any other call (Node's
    // engine needs no build, its first parse at that depth succeeds; an outer frame retries).
    if (isStackOverflow(cause)) throw cause;
    exhausted(cause);
  }
  engine = x;
  return x;
}

function isStackOverflow(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    getPrototypeOf(e) === RangeErrorPrototype &&
    (e as { message?: unknown }).message === STACK_OVERFLOW
  );
}

/** `s` as UTF-8 (Node's `Utf8Value`) in a fresh allocation of the engine. */
function copyIn(x: AdaExports, s: string): Utf8 {
  const room = s.length * 3;
  const ptr = x.rifty_alloc(room) >>> 0;
  if (ptr === 0) exhausted(undefined);
  return [ptr, encodeIntoUtf8(s, bytesAt(x, ptr, room)).written];
}

/**
 * `body` on the engine, which it leaves as it found it (inputs freed). Any throw out of it (a trap,
 * an allocation the module could not make, a stack overflow mid-call) drops the engine: its memory
 * may be mid-update; nothing is freed into it.
 */
function call<T>(body: (x: AdaExports) => T): T {
  const x = load();
  try {
    return body(x);
  } catch (error) {
    engine = undefined;
    if (x.rifty_out_of_memory() !== 0) exhausted(error);
    throw error;
  }
}

/** A fresh byte view of the engine's memory (a call may have grown it). */
function bytesAt(x: AdaExports, at: number, size: number): Uint8Array {
  return new Uint8ArrayCtor(
    apply(memoryBuffer as (this: WebAssembly.Memory) => ArrayBuffer, x.memory, []),
    at,
    size,
  );
}

/** The href and components the last successful parse/update left. */
function readResult(x: AdaExports): string {
  const components = new Uint32ArrayCtor(
    apply(memoryBuffer as (this: WebAssembly.Memory) => ArrayBuffer, x.memory, []),
    x.rifty_components() >>> 0,
    9,
  );
  for (let i = 0; i < 9; i++) urlComponents[i] = components[i] as number;
  return decodeUtf8(bytesAt(x, x.rifty_href_data() >>> 0, x.rifty_href_size() >>> 0), false, true);
}

type Utf8 = readonly [ptr: number, size: number];

/** node_url.cc `ThrowInvalidURL`: a plain TypeError, own `code`, `input` (and `base`), as UTF-8 round-trips them. */
function invalidUrl(x: AdaExports, input: Utf8, base: Utf8 | null): TypeError {
  const error = new TypeErrorCtor('Invalid URL');
  const own = (key: string, value: string) =>
    defineProperty(error, key, { value, writable: true, enumerable: true, configurable: true });
  own('code', 'ERR_INVALID_URL');
  own('input', decodeUtf8(bytesAt(x, input[0], input[1]), false, true));
  if (base !== null) own('base', decodeUtf8(bytesAt(x, base[0], base[1]), false, true));
  return error;
}

/** `BindingData::Parse(input, base, raiseException)`: the href, or undefined when not raising. */
function parse(input: string, base: unknown, raise: boolean): string | undefined {
  let failed: TypeError | undefined;
  const href = call((x) => {
    const i = copyIn(x, input);
    const b = typeof base === 'string' ? copyIn(x, base) : null;
    let out: string | undefined;
    if (x.rifty_parse(i[0], i[1], b?.[0] ?? 0, b?.[1] ?? 0, b === null ? 0 : 1) === 1)
      out = readResult(x);
    else if (raise) failed = invalidUrl(x, i, b);
    x.rifty_free(i[0]);
    if (b !== null) x.rifty_free(b[0]);
    return out;
  });
  if (failed !== undefined) throw failed;
  return href;
}

/** `BindingData::CanParse(input[, base])`. */
function canParse(input: string, base?: string): boolean {
  return call((x) => {
    const i = copyIn(x, input);
    const b = base === undefined ? null : copyIn(x, base);
    const ok = x.rifty_can_parse(i[0], i[1], b?.[0] ?? 0, b?.[1] ?? 0, b === null ? 0 : 1);
    x.rifty_free(i[0]);
    if (b !== null) x.rifty_free(b[0]);
    return ok === 1;
  });
}

/** `BindingData::Update(href, action, value)`: the new href, or false when the setter refused. */
function update(href: string, action: number, value: string): string | false {
  const out = call((x) => {
    const h = copyIn(x, href);
    const v = copyIn(x, value);
    const result = x.rifty_update(h[0], h[1], action >>> 0, v[0], v[1]);
    const updated = result === 1 ? readResult(x) : result === 0 ? false : null;
    x.rifty_free(h[0]);
    x.rifty_free(v[0]);
    return updated;
  });
  // Node: CHECK(out), a process abort. Reachable: ada can emit an href it does not re-parse
  // (`new URL('http://ςxn--/')`, then any setter); here a loud Error the program can catch (compat).
  if (out === null) throw new ErrorCtor('isolate-guest URL engine: update of an unparsable href');
  return out;
}

export const adaBinding = { parse, canParse, update, urlComponents };
