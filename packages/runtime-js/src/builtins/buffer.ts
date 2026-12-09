/**
 * `node:buffer` module surface — the `Buffer` polyfill lives in `@riftydev/io`
 * (ADR-0012); this assembles the module-level exports Node ships beside it.
 * Consumers importing this path (relative `./buffer.ts` or
 * `@riftydev/runtime-js/builtins`) and `require('node:buffer')` get the full set.
 */

import {
  Buffer,
  NotImplementedError,
  bufferConstants,
  getInspectMaxBytes,
  isAscii,
  isUtf8,
  kMaxLength,
  kStringMaxLength,
  setInspectMaxBytes,
  transcode,
} from '@riftydev/io';

export { Buffer, type BufferLike, type Encoding } from '@riftydev/io';

const g = globalThis as typeof globalThis & {
  Blob?: unknown;
  File?: unknown;
  atob?: unknown;
  btoa?: unknown;
};

/**
 * `node:buffer.resolveObjectURL(id)` — Node resolves a `blob:` URL minted by its
 * OWN `URL.createObjectURL` blob registry. rifty owns no such cross-realm
 * registry (the browser's `URL.createObjectURL` is opaque and not introspectable),
 * so this is a loud gap rather than a silent `undefined` lie (Fidelity).
 */
function resolveObjectURL(_id: string): never {
  throw new NotImplementedError('buffer.resolveObjectURL');
}

// Node's `lib/buffer.js` order: the `module.exports` literal, then `constants` (read-only, not
// configurable) and a live `INSPECT_MAX_BYTES` getter/setter over io's shared cell (it drives the
// inspector's `<Buffer …>` truncation), then the lazy `Blob`/`resolveObjectURL`, `File`.
const nodeBuffer = {
  Buffer,
  // `SlowBuffer(size)` is Node's deprecated never-pooled allocator: `allocUnsafeSlow` (no `this`).
  SlowBuffer: Buffer.allocUnsafeSlow,
  transcode,
  isUtf8,
  isAscii,
  kMaxLength,
  kStringMaxLength,
  // Browser-native re-exports (present in both the Worker realm and Node ≥18).
  btoa: g.btoa,
  atob: g.atob,
} as Record<string, unknown>;

Object.defineProperties(nodeBuffer, {
  constants: { value: bufferConstants(), writable: false, enumerable: true, configurable: false },
  INSPECT_MAX_BYTES: {
    enumerable: true,
    configurable: true,
    get: getInspectMaxBytes,
    set: setInspectMaxBytes,
  },
});
nodeBuffer.Blob = g.Blob;
nodeBuffer.resolveObjectURL = resolveObjectURL;
nodeBuffer.File = g.File;

export default nodeBuffer;
