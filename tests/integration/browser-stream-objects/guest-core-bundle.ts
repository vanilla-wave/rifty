/**
 * Test-only helper: bundles Node v24.16.0's generated stream core
 * (`packages/io/src/streams/node/generated/node-streams.js` + `node-primordials.ts`) with a
 * guest-realm bindings adapter into one self-contained CJS string. Unpacking that file into a
 * browser host's VFS (Workbench COI or SDK no-COI) lets guest test scripts run the real 8a stream
 * core over live browser-host objects with 0 lines of product code.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');

const ENTRY = `
import createNodeStreamCore from './packages/io/src/streams/node/generated/node-streams.js';
import { primordials } from './packages/io/src/primordials/node-primordials.ts';
import { ZLIB_CONSTANTS } from './packages/io/src/streams/node/zlib-constants.ts';

class GuestNotImplementedError extends Error {
  constructor(feature) {
    super(feature + ' is not implemented');
    this.name = 'NotImplementedError';
    this.feature = feature;
  }
}

const {
  ArrayBufferIsView,
  ArrayBufferPrototypeGetByteLength,
  Int32Array: Int32ArrayCtor,
  ReflectGetOwnPropertyDescriptor,
  Symbol: SymbolCtor,
  SymbolHasInstance,
  SymbolSpecies,
  TypedArrayPrototypeGetSymbolToStringTag,
  uncurryThis,
} = primordials;

const getterOf = (C, key) => {
  const get = typeof C === 'function' ? ReflectGetOwnPropertyDescriptor(C.prototype, key)?.get : undefined;
  return get === undefined ? undefined : uncurryThis(get);
};

const sharedArrayBufferByteLength = getterOf(globalThis.SharedArrayBuffer, 'byteLength');

function branded(get, value) {
  if (get === undefined) return false;
  try {
    get(value);
    return true;
  } catch {
    return false;
  }
}

const gap = (feature) => () => { throw new GuestNotImplementedError(feature); };
const gapClass = (feature) => class { constructor() { throw new GuestNotImplementedError(feature); } };

export function createGuestStreamCore(proc) {
  const g = globalThis;
  const blobSize = getterOf(g.Blob, 'size');
  const readableLocked = getterOf(g.ReadableStream, 'locked');
  const writableLocked = getterOf(g.WritableStream, 'locked');
  const utilMod = require('node:util');
  const utilTypes = require('node:util/types');
  const bufMod = require('node:buffer');
  const FastBuffer = bufMod.Buffer[SymbolSpecies];
  const kIsNodeError = SymbolCtor('kIsNodeError');

  const MODULES = {
    __proto__: null,
    async_hooks: () => require('node:async_hooks'),
    buffer: () => require('node:buffer'),
    events: () => require('node:events'),
    fs: () => require('node:fs'),
    'rifty-io/errors': () => ({ kIsNodeError }),
    string_decoder: () => require('node:string_decoder'),
    url: () => require('node:url'),
    util: () => require('node:util'),
    'internal/abort_controller': () => ({
      AbortController: g.AbortController,
      AbortSignal: g.AbortSignal,
    }),
    'internal/async_hooks': () => ({ symbols: { owner_symbol: SymbolCtor('owner_symbol') } }),
    'internal/blob': () => ({ isBlob: (o) => branded(blobSize, o) }),
    'internal/buffer': () => ({ FastBuffer }),
    'internal/encoding': () => ({ TextEncoder: g.TextEncoder }),
    'internal/event_target': () => ({
      kResistStopPropagation: SymbolCtor('kResistStopPropagation'),
      kWeakHandler: SymbolCtor('kWeak'),
    }),
    'internal/fs/promises': () => ({
      FileHandle: class FileHandle {
        constructor() { throw new GuestNotImplementedError('fs.promises.FileHandle'); }
        static [SymbolHasInstance]() { return false; }
      },
      kRef: SymbolCtor('kRef'),
      kUnref: SymbolCtor('kUnref'),
    }),
    'internal/process/task_queues': () => ({ queueMicrotask: g.queueMicrotask }),
    'internal/process/warning': () => ({ emitWarningSync: gap('process.emitWarningSync') }),
    'internal/util/debuglog': () => ({ debuglog: utilMod.debuglog }),
    'internal/util/inspect': () => ({ inspect: utilMod.inspect, format: utilMod.format }),
    'internal/util/types': () => ({
      isAnyArrayBuffer: (...args) =>
        branded(ArrayBufferPrototypeGetByteLength, args[0]) ||
        branded(sharedArrayBufferByteLength, args[0]),
      isArrayBufferView: ArrayBufferIsView,
      isUint8Array: (value) => TypedArrayPrototypeGetSymbolToStringTag(value) === 'Uint8Array',
    }),
    'internal/v8/startup_snapshot': () => ({ namespace: { isBuildingSnapshot: () => 0 } }),
    'internal/webstreams/queuingstrategies': () => ({
      ByteLengthQueuingStrategy: g.ByteLengthQueuingStrategy,
      CountQueuingStrategy: g.CountQueuingStrategy,
    }),
    'internal/webstreams/readablestream': () => ({
      ReadableStream: g.ReadableStream,
      isReadableStream: (value) => branded(readableLocked, value),
    }),
    'internal/webstreams/writablestream': () => ({
      WritableStream: g.WritableStream,
      isWritableStream: (value) => branded(writableLocked, value),
    }),
  };

  const INTERNAL = {
    __proto__: null,
    constants: () => ({ zlib: ZLIB_CONSTANTS }),
    stream_wrap: () => ({
      WriteWrap: gapClass('stream_wrap.WriteWrap'),
      ShutdownWrap: gapClass('stream_wrap.ShutdownWrap'),
      kReadBytesOrError: 0,
      kArrayBufferOffset: 1,
      kBytesWritten: 2,
      kLastWriteWasAsync: 3,
      streamBaseState: new Int32ArrayCtor(4),
    }),
    types: () => ({ isNativeError: utilTypes.isNativeError, isPromise: utilTypes.isPromise }),
    uv: () => ({ UV_EOF: -4095, errname: gap('uv.errname'), getErrorMap: gap('uv.getErrorMap') }),
    zlib: gap('zlib engine binding'),
  };

  const cached = (table, kind) => {
    const done = { __proto__: null };
    return (id) => {
      if (id in done) return done[id];
      const make = table[id];
      if (make === undefined) throw new Error('guest-node-core: no ' + kind + ' ' + id);
      done[id] = make();
      return done[id];
    };
  };

  const core = createNodeStreamCore(cached(INTERNAL, 'internalBinding'), cached(MODULES, 'binding'), proc);
  return core('stream');
}
`;

let cachedBundle: string | undefined;

export function buildGuestCoreBundle(): string {
  if (cachedBundle !== undefined) return cachedBundle;
  const result = esbuild.buildSync({
    stdin: {
      contents: ENTRY,
      resolveDir: repo,
      loader: 'ts',
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    write: false,
  });
  const file = result.outputFiles[0];
  if (file === undefined) throw new Error('esbuild produced no output for guest-core-bundle');
  cachedBundle = file.text;
  return cachedBundle;
}
