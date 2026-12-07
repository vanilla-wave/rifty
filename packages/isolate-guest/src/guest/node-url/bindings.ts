/**
 * Inputs of Node v24.16.0's generated `internal/url` (ADR-0590): Node's own `primordials` (io,
 * ADR-0580), `internalBinding('url')` over ada.wasm (`ada.ts`), Node's error texts and validators.
 * Evaluated before every runtime module (`install.ts`), so what the runtime reads at its load —
 * `inspect`, `querystring`, `Blob` — is bound once it has loaded (`bindUrlRuntime`), before guest
 * code. What only Node's own `fileURLToPath`/`pathToFileURL`/`domainTo*`/`getURLOrigin` reach —
 * unexported here (rifty's `url` module keeps its own) — throws by name.
 */
import { primordials } from '@riftydev/io';
import { NODE_PROCESS_IDENTITY } from '@riftydev/runtime-js/builtins/process-identity';
import { notImplemented } from '../loud.ts';
import { codes, hideStackFrames } from '../node-errors.ts';
import { jsTransferable, kEmptyObject, kEnumerableProperty } from '../node-internal.ts';
import { guestRandomUUID } from '../web-shim.ts';
import { adaBinding } from './ada.ts';
import createNodeUrl from './generated/node-url.js';

type Fn = (...args: never[]) => unknown;
const apply = Reflect.apply;
const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const getPrototypeOf = Object.getPrototypeOf;
const isArray = Array.isArray;
const replace = RegExp.prototype[Symbol.replace];
const freeze = Object.freeze;

/** What the runtime provides once loaded (`entry.ts`). */
export interface UrlRuntime {
  readonly inspect: (value: unknown, options?: never) => string;
  /** `require('querystring')`: Node reads its `unescape` live (a guest's patch reaches it). */
  readonly querystring: () => { readonly unescape: Fn };
  /** The evaluated `internal/blob` (node-blob). */
  readonly blob: { readonly isBlob: (value: unknown) => boolean; readonly kHandle: symbol };
}
let runtime: UrlRuntime | undefined;
export function bindUrlRuntime(bound: UrlRuntime): void {
  runtime = bound;
}
function loaded(): UrlRuntime {
  if (runtime === undefined) throw new Error('isolate-guest URL: used before the runtime loaded');
  return runtime;
}

/** `internal/util/inspect`'s `inspect`: `.custom` is read when the classes are defined. */
function inspect(value: unknown, options?: unknown): string {
  return loaded().inspect(value, options as never);
}
inspect.custom = Symbol.for('nodejs.util.inspect.custom');

/** Reached only by Node's file-URL and domain helpers, which the guest does not export. */
const unexported = (what: string) => (): never => {
  throw notImplemented(`isolate-host.internal/url ${what}`, 'not exported by the rifty guest');
};

// --- internal/util: Node's text ---
// biome-ignore lint/suspicious/noControlCharactersInRegex: Node's text (ESC of an ANSI colour code).
const colorRegExp = /\u001b\[\d\d?m/g;
function getConstructorOf(obj: unknown): Fn | null {
  let o = obj;
  while (o) {
    const descriptor = getOwnPropertyDescriptor(o, 'constructor');
    if (
      descriptor !== undefined &&
      typeof descriptor.value === 'function' &&
      descriptor.value.name !== ''
    )
      return descriptor.value;
    o = getPrototypeOf(o);
  }
  return null;
}
/** Node runs the captured `RegExp.prototype[Symbol.replace]` of another realm; this one's, captured. */
function SideEffectFreeRegExpPrototypeSymbolReplace(
  regex: RegExp,
  string: string,
  replacement: string,
): string {
  return apply(replace, regex, [string, replacement]) as string;
}

// --- internal/validators: the two `internal/url` calls, Node's text ---
type HideErr = new (...args: unknown[]) => Error;
const ERR_INVALID_ARG_TYPE = codes.ERR_INVALID_ARG_TYPE.HideStackFramesError as HideErr;
const kValidateObjectNone = 0;
const kValidateObjectAllowNullable = 1 << 0;
const kValidateObjectAllowArray = 1 << 1;
const kValidateObjectAllowFunction = 1 << 2;
const kValidateObjectAllowObjects = kValidateObjectAllowArray | kValidateObjectAllowFunction;

const BOUND: Readonly<Record<string, unknown>> = {
  // Destructured at load; only Node's `fileURLToPathBuffer` and Win32 helpers call it.
  buffer: {
    Buffer: Object.assign(unexported('Buffer'), {
      from: unexported('Buffer.from'),
      concat: unexported('Buffer.concat'),
    }),
  },
  'internal/blob': {
    get isBlob() {
      return loaded().blob.isBlob;
    },
    get kHandle() {
      return loaded().blob.kHandle;
    },
  },
  'internal/crypto/random': { randomUUID: guestRandomUUID },
  'internal/data_url': { percentDecode: unexported('percentDecode') },
  'internal/errors': { codes },
  'internal/process/per_thread': { platform: NODE_PROCESS_IDENTITY.platform },
  'internal/util': freeze({
    __proto__: null,
    getConstructorOf,
    removeColors: (str: string) => apply(replace, colorRegExp, [str, '']) as string,
    kEnumerableProperty,
    kEmptyObject,
    SideEffectFreeRegExpPrototypeSymbolReplace,
    isWindows: false,
  }),
  'internal/util/inspect': { inspect },
  'internal/validators': freeze({
    __proto__: null,
    kValidateObjectAllowObjects,
    validateFunction: hideStackFrames((value: unknown, name: string) => {
      if (typeof value !== 'function') throw new ERR_INVALID_ARG_TYPE(name, 'Function', value);
    }),
    validateObject: hideStackFrames(
      (value: unknown, name: string, options: number = kValidateObjectNone) => {
        if (options === kValidateObjectNone) {
          if (value === null || isArray(value))
            throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
          if (typeof value !== 'object') throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
        } else {
          const throwOnNullable = (kValidateObjectAllowNullable & options) === 0;
          if (throwOnNullable && value === null)
            throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
          const throwOnArray = (kValidateObjectAllowArray & options) === 0;
          if (throwOnArray && isArray(value)) throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
          const throwOnFunction = (kValidateObjectAllowFunction & options) === 0;
          const typeofValue = typeof value;
          if (typeofValue !== 'object' && (throwOnFunction || typeofValue !== 'function'))
            throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
        }
      },
    ),
  }),
  'internal/worker/js_transferable': jsTransferable,
  path: {
    get win32() {
      return unexported('path.win32')();
    },
    get posix() {
      return unexported('path.posix')();
    },
    get sep() {
      return unexported('path.sep')();
    },
  },
  // Node calls `querystring.unescape(buf)`: the live member, with the module as `this`.
  querystring: {
    unescape(...args: unknown[]) {
      const qs = loaded().querystring();
      return apply(qs.unescape, qs, args);
    },
  },
};
const BINDINGS: Readonly<Record<string, unknown>> = {
  // Node's `internalBinding('blob')`: no store, so no `blob:nodedata:` URL is ever minted.
  blob: {
    storeDataObject: (): never => {
      throw notImplemented(
        'isolate-host.URL.createObjectURL',
        'no blob URL store in the rifty isolate host, ADR-0590',
      );
    },
    // Node removes the id from its store; none was ever stored here: nothing to remove.
    revokeObjectURL: (): void => {},
  },
  url: {
    ...adaBinding,
    domainToASCII: unexported('domainToASCII'),
    domainToUnicode: unexported('domainToUnicode'),
    getOrigin: unexported('getOrigin'),
    pathToFileURL: unexported('pathToFileURL'),
  },
  url_pattern: {
    URLPattern: (): never => {
      throw notImplemented('URLPattern');
    },
  },
};
function bound(table: Readonly<Record<string, unknown>>, id: string): unknown {
  if (!Object.hasOwn(table, id)) throw new Error(`node-url: unbound ${id}`);
  return table[id];
}

/** Node's `internal/url`, evaluated once at bundle load. */
export const nodeUrl = createNodeUrl(
  primordials,
  (id) => bound(BINDINGS, id),
  (id) => bound(BOUND, id),
  { platform: NODE_PROCESS_IDENTITY.platform },
) as {
  readonly URL: new (input: string, base?: string) => URL;
  readonly URLSearchParams: new (init?: unknown) => URLSearchParams;
  readonly installObjectURLMethods: () => void;
};
