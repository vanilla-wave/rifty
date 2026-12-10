/**
 * Re-export shim — stream primitives live in `@riftydev/io` per ADR-0012.
 * Consumers that import this path (relative `./stream.ts` or
 * `@riftydev/runtime-js/builtins`) continue to work bit-identically.
 */

import {
  Buffer,
  Duplex,
  PassThrough,
  Readable,
  Stream,
  Transform,
  Writable,
  addAbortSignal,
  compose,
  finished,
  getDefaultHighWaterMark,
  isDisturbed,
  isErrored,
  isReadable,
  isWritable,
  pipeline,
  setDefaultHighWaterMark,
  unpooledConcat,
  unpooledFromString,
} from '@riftydev/io';

type StreamModule = typeof Stream & {
  Readable: typeof Readable;
  Writable: typeof Writable;
  Duplex: typeof Duplex;
  Transform: typeof Transform;
  PassThrough: typeof PassThrough;
  pipeline: typeof pipeline;
  finished: typeof finished;
  compose: typeof compose;
  Stream: typeof Stream;
  addAbortSignal: typeof addAbortSignal;
  getDefaultHighWaterMark: typeof getDefaultHighWaterMark;
  setDefaultHighWaterMark: typeof setDefaultHighWaterMark;
  isReadable: typeof isReadable;
  isWritable: typeof isWritable;
  isErrored: typeof isErrored;
  isDisturbed: typeof isDisturbed;
};

export {
  Readable,
  Writable,
  Duplex,
  Transform,
  PassThrough,
  Stream,
  pipeline,
  finished,
  compose,
  addAbortSignal,
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  isReadable,
  isWritable,
  isErrored,
  isDisturbed,
  type ReadableOptions,
  type WritableOptions,
  type WriteChunk,
  type DuplexOptions,
  type TransformOptions,
} from '@riftydev/io';

// `require('stream')` in Node IS the legacy `Stream` constructor with the
// modern classes attached as statics (and `Stream.Stream === Stream`). Match
// that shape so `util.inherits(X, require('stream'))` works (e.g. `send`).
const stream: StreamModule = Object.assign(Stream, {
  Readable,
  Writable,
  Duplex,
  Transform,
  PassThrough,
  pipeline,
  finished,
  compose,
  Stream,
  addAbortSignal,
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  isReadable,
  isWritable,
  isErrored,
  isDisturbed,
});
export default stream;

// ───────────────────────────── stream/consumers ─────────────────────────────
// Node's `node:stream/consumers`: drain a stream (or async iterable, or web
// ReadableStream) into a single value. opencode reaches `buffer`/`text` (child
// stdout in `util/process.ts`, `cli/cmd/providers.ts`, `lsp/server.ts`); the
// full set is implemented for parity. Faithful: each accumulates the chunks then
// coerces, exactly like Node's implementation (which is `for await` over the
// stream).

type ConsumableStream =
  | AsyncIterable<unknown>
  | { getReader(): { read(): Promise<{ done: boolean; value?: unknown }> } };

function chunkToBuffer(chunk: unknown): Buffer {
  if (typeof chunk === 'string') return unpooledFromString(chunk, 'utf8');
  if (Buffer.isBuffer(chunk)) return chunk as Buffer;
  if (chunk instanceof Uint8Array)
    return Buffer.from(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength);
  if (chunk instanceof ArrayBuffer) return Buffer.from(chunk);
  if (ArrayBuffer.isView(chunk))
    return Buffer.from(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.byteLength);
  // objectMode-ish/loose values: coerce to string like Node does on a non-binary
  // chunk rather than dropping it.
  return unpooledFromString(String(chunk), 'utf8');
}

/** Visit each chunk as it arrives (Node's consumers read inside the loop). */
async function eachChunk(source: ConsumableStream, visit: (chunk: unknown) => void): Promise<void> {
  if (typeof (source as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
    for await (const chunk of source as AsyncIterable<unknown>) visit(chunk);
  } else if (typeof (source as { getReader?: unknown }).getReader === 'function') {
    // Web ReadableStream that is not async-iterable in this realm: drain it via
    // a reader so Node's "accepts a web stream too" contract still holds.
    const reader = (
      source as { getReader(): { read(): Promise<{ done: boolean; value?: unknown }> } }
    ).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) visit(value);
    }
  } else {
    throw new TypeError('The "stream" argument must be an async iterable or a ReadableStream.');
  }
}

async function consume(source: ConsumableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await eachChunk(source, (chunk) => chunks.push(chunkToBuffer(chunk)));
  // Node: `Buffer.from(await arrayBuffer(stream))` of a Blob — its own store, never the pool.
  return unpooledConcat(chunks);
}

export const streamConsumers = {
  buffer(source: ConsumableStream): Promise<Buffer> {
    return consume(source);
  },
  async arrayBuffer(source: ConsumableStream): Promise<ArrayBuffer> {
    const b = await consume(source);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  },
  // Node: strings verbatim, bytes via one default TextDecoder (strips a BOM).
  async text(source: ConsumableStream): Promise<string> {
    const decoder = new TextDecoder();
    let out = '';
    await eachChunk(source, (chunk) => {
      out +=
        typeof chunk === 'string' ? chunk : decoder.decode(chunkToBuffer(chunk), { stream: true });
    });
    return out + decoder.decode();
  },
  async json(source: ConsumableStream): Promise<unknown> {
    return JSON.parse(await streamConsumers.text(source));
  },
  async blob(source: ConsumableStream): Promise<Blob> {
    // `globalThis.`: an unbound `Blob` makes esbuild rename the isolate guest's `class Blob` (ADR-0578).
    return new globalThis.Blob([await consume(source)]);
  },
};
