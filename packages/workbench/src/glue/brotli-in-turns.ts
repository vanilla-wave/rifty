/**
 * Brotli through `brotli-compress`'s streaming encoder, CHUNK_BYTES of input per call and a
 * macrotask turn after each: the same bytes as its one-shot `compress` (brotli-in-turns.test.ts),
 * but the caller's thread is held only for the longest call — one metablock's work — not the whole
 * input (ADR-0546 §Consequences). The input is the caller's own buffer, read only here.
 */
// The longest call is one metablock's work: 5.9 s at 16 KiB and 256 KiB chunks alike on the Vite
// TAR (9.8 s at 1 MiB); 256 KiB takes the fewest turns at that bound (brotli-snapshot-production-evidence.md).
export const CHUNK_BYTES = 256 * 1024;
const OUTPUT_BYTES = 64 * 1024;

type Codec = typeof import('brotli-compress');
// brotli-compress@2.2.2 instantiates its WASM on first use with no single-flight: two cold callers
// make two instances, the later replacing the exports under the first one's live stream (a Rust
// borrow error or another caller's bytes: brotli-in-turns.concurrent.test.ts). One warm-up per
// realm, every call awaits it: a module-level memoised promise, the bring-up idiom of net's sqlite
// engine. Other code in this realm calling brotli-compress cold at the same time can still race it
// (ADR-0546 §Consequences).
let codec: Promise<Codec> | undefined;
function warmCodec(): Promise<Codec> {
  if (codec === undefined) {
    codec = import('brotli-compress')
      .then(async (module) => {
        await module.compress(new Uint8Array(0), { quality: 0 });
        return module;
      })
      .catch((error: unknown) => {
        codec = undefined; // the next call warms again, as brotli-compress itself would
        throw error;
      });
  }
  return codec;
}

// A posted message, not setTimeout: no nested-timer clamp or hidden-tab timer throttling in
// Chromium, and fake timers do not stop it.
const turn = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

export async function brotliInTurns(
  input: Uint8Array,
  quality: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const { BrotliStreamResultCode, createCompressStream } = await warmCodec();
  const stream = await createCompressStream({ quality });
  const parts: Uint8Array[] = [];
  let size = 0;
  const call = (chunk: Uint8Array | null) => {
    const result = stream.compress(chunk, OUTPUT_BYTES);
    const { code, buf } = result;
    const read = result.input_offset;
    result.free();
    parts.push(buf);
    size += buf.byteLength;
    return { code, read };
  };
  try {
    for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
      const chunk = input.subarray(offset, offset + CHUNK_BYTES);
      for (let read = 0; read < chunk.byteLength; ) {
        const result = call(chunk.subarray(read));
        read +=
          result.code === BrotliStreamResultCode.NeedsMoreOutput ? result.read : chunk.byteLength;
      }
      await turn();
    }
    while (call(null).code !== BrotliStreamResultCode.ResultSuccess);
  } finally {
    stream.free();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
