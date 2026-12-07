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

const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function brotliInTurns(
  input: Uint8Array,
  quality: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const { BrotliStreamResultCode, createCompressStream } = await import('brotli-compress');
  const stream = await createCompressStream({ quality });
  const parts: Uint8Array[] = [];
  let size = 0;
  const call = (chunk: Uint8Array | null) => {
    const result = stream.compress(chunk, OUTPUT_BYTES);
    parts.push(result.buf);
    size += result.buf.byteLength;
    return result;
  };
  try {
    for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
      const chunk = input.subarray(offset, offset + CHUNK_BYTES);
      for (let read = 0; read < chunk.byteLength; ) {
        const result = call(chunk.subarray(read));
        read +=
          result.code === BrotliStreamResultCode.NeedsMoreOutput
            ? result.input_offset
            : chunk.byteLength;
      }
      await turn();
    }
    while (call(null).code !== BrotliStreamResultCode.ResultSuccess);
  } finally {
    stream.free();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts.splice(0)) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
