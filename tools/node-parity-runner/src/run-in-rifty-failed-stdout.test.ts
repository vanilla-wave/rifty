// A failed run's error carries what the run printed first (`RUN_STDOUT`), in the current realm and
// out of the seeded process's Worker: unit 8b's in-process rows keep their lines when a run fails.
import { describe, expect, it } from 'vitest';
import { RUN_STDOUT, runInRifty } from './run-in-rifty.ts';
import type { ParityCase } from './types.ts';

// Past the 1 s drain cap, after one printed line.
const late: ParityCase = {
  code: "console.log('early'); setTimeout(() => console.log('late'), 1500);",
};
const failed = (c: ParityCase): Promise<unknown> =>
  runInRifty(c).then(
    () => null,
    (e: unknown) => e,
  );

describe('runInRifty: a failed run carries its stdout', () => {
  it('in the current realm', async () => {
    const error = await failed(late);
    expect(String(error)).toMatch(/keepalive drain cap \(1000ms\)/);
    expect((error as { [RUN_STDOUT]?: unknown })[RUN_STDOUT]).toBe('early\n');
  });
  it('out of the seeded process Worker', async () => {
    const error = await failed({ ...late, stdin: [] });
    expect(String(error)).toMatch(/keepalive drain cap \(1000ms\)/);
    expect((error as { [RUN_STDOUT]?: unknown })[RUN_STDOUT]).toBe('early\n');
  });
});
