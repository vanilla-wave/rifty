import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_BYTES, brotliInTurns } from './brotli-in-turns.ts';

// The codec boundary only: the real streaming encoder, wrapped to count its calls and fail on its Nth.
const fault = vi.hoisted(() => ({ failAt: 0, calls: 0, freed: 0, onCall: () => {} }));
vi.mock('brotli-compress', async (importOriginal) => {
  const real = await importOriginal<typeof import('brotli-compress')>();
  return {
    ...real,
    createCompressStream: async (options: Parameters<typeof real.createCompressStream>[0]) => {
      const stream = await real.createCompressStream(options);
      return {
        compress(input: Uint8Array | null, outputSize: number) {
          fault.onCall();
          if (++fault.calls === fault.failAt) throw new Error('encoder fault');
          return stream.compress(input, outputSize);
        },
        free() {
          fault.freed++;
          stream.free();
        },
      };
    },
  };
});

afterEach(() => {
  Object.assign(fault, { failAt: 0, calls: 0, freed: 0, onCall: () => {} });
});

describe('brotliInTurns between chunks', () => {
  it("gives the caller's timers a turn between every two chunks", async () => {
    let turns = 0;
    let done = false;
    const count = () =>
      setTimeout(() => {
        turns++;
        if (!done) count();
      }, 0);
    count();
    const seen: number[] = [];
    fault.onCall = () => seen.push(turns);
    // Compressible: one call per chunk, then the finishing call(s).
    await brotliInTurns(
      new Uint8Array(6 * CHUNK_BYTES).map((_, i) => (i >> 12) & 0x0f),
      11,
    );
    done = true;
    const perChunk = seen.slice(0, 6);
    for (let i = 1; i < perChunk.length; i++) expect(perChunk[i]).toBeGreaterThan(perChunk[i - 1]!);
  });
});

describe('brotliInTurns when the encoder fails midway', () => {
  it('rejects with the encoder error and frees the stream once', async () => {
    fault.failAt = 3; // after two chunks, each followed by a turn
    const input = new Uint8Array(4 * CHUNK_BYTES).map((_, i) => (i * 31) & 0xff);
    await expect(brotliInTurns(input, 11)).rejects.toThrow('encoder fault');
    expect(fault.calls).toBe(3);
    expect(fault.freed).toBe(1);
  });
});
