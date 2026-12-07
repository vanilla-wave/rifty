import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { brotliInTurns } from './brotli-in-turns.ts';
import { parseDepSnapshot, serializeDepSnapshotTar } from './dep-snapshot.ts';

// Its own file: brotli-compress is cold in this worker until these rows run. brotli-compress@2.2.2
// instantiates its WASM on first use with no single-flight: two cold callers made two instances, the
// later replacing the module's exports under the first one's live stream (a Rust borrow error, or
// another caller's bytes).
// q11 on 2 × 600 KB: 7.7 s on EPYC 9V74 (CI) × 1.45 → about 11 s on 7763, derived; correct from the
// first 7763 draw.
describe('brotliInTurns, two cold callers at once', { timeout: 30_000 }, () => {
  it("each gets its own input's one-shot bytes", async () => {
    const json = gunzipSync(
      await readFile(
        new URL(
          '../../../../apps/playground/public/snapshots/vite-node-modules.json.gz',
          import.meta.url,
        ),
      ),
    ).toString();
    const vite = new Uint8Array(serializeDepSnapshotTar(parseDepSnapshot(json)));
    const inputs = [vite.subarray(0, 600_000), vite.subarray(600_000, 1_200_000)];
    const streamed = await Promise.allSettled(inputs.map((input) => brotliInTurns(input, 11)));
    const { compress } = await import('brotli-compress');
    const oneShot = [];
    for (const input of inputs) oneShot.push(await compress(input, { quality: 11 }));
    const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    expect(
      streamed.map((r) => (r.status === 'fulfilled' ? sha(r.value) : String(r.reason))),
    ).toEqual(oneShot.map(sha));
  });
});
