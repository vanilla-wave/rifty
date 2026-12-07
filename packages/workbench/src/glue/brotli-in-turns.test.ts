import { readFile } from 'node:fs/promises';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { compress } from 'brotli-compress';
import { beforeAll, describe, expect, it } from 'vitest';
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

async function sameAsOneShot(input: Uint8Array) {
  const streamed = await brotliInTurns(input, 11);
  expect(streamed).toEqual(await compress(input, { quality: 11 }));
  expect(new Uint8Array(brotliDecompressSync(streamed))).toEqual(input);
}

// q11 is the cost: 0.5–5.6 s a row locally (i5-13600KF); the bound is set from this PR's CI on EPYC 7763.
describe('brotliInTurns: one-shot bytes, a turn between chunks', { timeout: 60_000 }, () => {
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

  it('gives the caller a macrotask turn while it runs', async () => {
    let turns = 0;
    const count = () =>
      setTimeout(() => {
        turns++;
        if (!done) count();
      }, 0);
    let done = false;
    count();
    await brotliInTurns(vite.subarray(0, 4 * CHUNK_BYTES), 11);
    done = true;
    expect(turns).toBeGreaterThanOrEqual(4);
  });
});
