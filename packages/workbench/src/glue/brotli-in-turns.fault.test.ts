import { brotliDecompressSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_BYTES, brotliInTurns } from './brotli-in-turns.ts';

// The codec boundary only: the real encoder, wrapped to count warm-ups, streams and calls, and to
// fail a warm-up or the Nth stream call.
const initial = () => ({
  failAt: 0,
  calls: 0,
  freed: 0,
  streams: 0,
  warmUps: 0,
  warmUpFails: 0,
  onCall: () => {},
});
const fault = vi.hoisted(() => ({
  failAt: 0,
  calls: 0,
  freed: 0,
  streams: 0,
  warmUps: 0,
  warmUpFails: 0,
  onCall: () => {},
}));
vi.mock('brotli-compress', async (importOriginal) => {
  const real = await importOriginal<typeof import('brotli-compress')>();
  return {
    ...real,
    compress: async (...args: Parameters<typeof real.compress>) => {
      fault.warmUps++;
      if (fault.warmUpFails > 0) {
        fault.warmUpFails--;
        throw new Error('warm-up fault');
      }
      return real.compress(...args);
    },
    createCompressStream: async (options: Parameters<typeof real.createCompressStream>[0]) => {
      fault.streams++;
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
  Object.assign(fault, initial());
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

describe('brotliInTurns warm-up', () => {
  it('a rejected warm-up rejects every caller waiting on it; the next call warms again', async () => {
    vi.resetModules(); // a cold brotli-in-turns: its warm-up not yet run
    const { brotliInTurns: cold } = await import('./brotli-in-turns.ts');
    fault.warmUpFails = 1;
    const input = new Uint8Array(CHUNK_BYTES + 1).map((_, i) => (i >> 8) & 0xff);
    const waiting = await Promise.allSettled([cold(input, 11), cold(input, 11)]);
    expect(waiting.map((r) => r.status === 'rejected' && String(r.reason))).toEqual([
      'Error: warm-up fault',
      'Error: warm-up fault',
    ]);
    expect([fault.warmUps, fault.streams]).toEqual([1, 0]); // one shared warm-up, no stream opened
    const out = await cold(input, 11);
    expect([fault.warmUps, fault.streams]).toEqual([2, 1]);
    expect(Buffer.compare(brotliDecompressSync(out), input)).toBe(0);
  });
});

describe("the turns' message channels", () => {
  const input = new Uint8Array(4 * CHUNK_BYTES).map((_, i) => (i * 31) & 0xff);

  it('every channel a run opens is closed, after a run and after a rejection midway', async () => {
    const channels = { opened: 0, closed: 0 };
    // The real MessageChannel, counted: a channel counts as closed once either port is closed.
    class Counted extends MessageChannel {
      constructor() {
        super();
        channels.opened++;
        let closed = false;
        for (const port of [this.port1, this.port2]) {
          const close = port.close.bind(port);
          port.close = () => {
            if (!closed) channels.closed++;
            closed = true;
            close();
          };
        }
      }
    }
    vi.stubGlobal('MessageChannel', Counted);
    try {
      await brotliInTurns(input, 11);
      expect(channels.opened).toBeGreaterThanOrEqual(4);
      expect(channels.closed).toBe(channels.opened);
      fault.failAt = fault.calls + 3;
      await expect(brotliInTurns(input, 11)).rejects.toThrow('encoder fault');
      expect(channels.closed).toBe(channels.opened);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Node >= 24 (engines), Chromium pages and workers all have it; elsewhere the first turn throws.
  it('a realm without MessageChannel: rejects at the first turn, the stream freed', async () => {
    vi.stubGlobal('MessageChannel', undefined);
    try {
      await expect(brotliInTurns(input, 11)).rejects.toThrow(TypeError);
      expect([fault.calls, fault.freed]).toEqual([1, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
