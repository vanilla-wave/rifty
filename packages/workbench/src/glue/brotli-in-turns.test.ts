import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { compress } from 'brotli-compress';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CHUNK_BYTES, brotliInTurns } from './brotli-in-turns.ts';
import { parseDepSnapshot, serializeDepSnapshotTar } from './dep-snapshot.ts';

// The contract: the streamed encoder's bytes are its one-shot `compress` bytes (ADR-0546 q11).
let vite: Uint8Array;
beforeAll(async () => {
  const json = gunzipSync(
    await readFile(
      new URL(
        '../../../../apps/playground/public/snapshots/vite-node-modules.json.gz',
        import.meta.url,
      ),
    ),
  ).toString();
  vite = new Uint8Array(serializeDepSnapshotTar(parseDepSnapshot(json)));
});

// Digests, not toEqual: a diff of two MiB-sized arrays takes minutes of CPU.
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function sameAsOneShot(input: Uint8Array) {
  const streamed = await brotliInTurns(input, 11);
  expect(sha(streamed)).toBe(sha(await compress(input, { quality: 11 })));
  expect(sha(brotliDecompressSync(streamed))).toBe(sha(input));
}

// q11 is the cost; the longest row, 2 MiB: 9.4–9.9 s on EPYC 9V74 (2 CI runs) × 1.45 → about 14 s on
// 7763, derived; correct from the first 7763 draw.
describe('brotliInTurns: one-shot bytes, a turn between chunks', { timeout: 30_000 }, () => {
  it.each([
    ['empty', 0],
    ['under one chunk', 100],
    ['exactly one chunk', CHUNK_BYTES],
    ['a last chunk of 1 byte', CHUNK_BYTES + 1],
    ['whole chunks', 2 * CHUNK_BYTES],
    ['whole chunks and a last of 1 byte', 2 * CHUNK_BYTES + 1],
  ])('edge: %s (%i bytes)', async (_, length) => {
    await sameAsOneShot(vite.subarray(0, length));
  });

  it('a real snapshot TAR over many chunks (2 MiB of the committed Vite one)', async () => {
    await sameAsOneShot(vite.subarray(0, 2 * 1024 * 1024));
  });

  // Incompressible input fills the 64 KiB output before a 256 KiB chunk is read: the NeedsMoreOutput
  // branch resumes from input_offset (18 times on these 2 MiB; Vite's first 2 MiB never take it).
  it('incompressible bytes: the encoder asks for output room mid-chunk', async () => {
    let x = 0x9e3779b9;
    const noise = new Uint8Array(2 * 1024 * 1024).map(() => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return x & 0xff;
    });
    await sameAsOneShot(noise);
  });

  it('finishes under fake timers (a caller testing with vi.useFakeTimers)', async () => {
    vi.useFakeTimers();
    try {
      await sameAsOneShot(vite.subarray(0, 2 * CHUNK_BYTES + 1));
    } finally {
      vi.useRealTimers();
    }
  });
});
