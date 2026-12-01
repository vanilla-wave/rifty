// A run's stdout reaches `withRunStdout`'s caller as it is printed, whatever ends the run and whatever it throws:
// unit 8b's in-process rows keep their lines when a run fails.
import { describe, expect, it } from 'vitest';
import { runInRifty } from './run-in-rifty.ts';
import { withRunStdout } from './run-stdout.ts';
import type { ParityCase } from './types.ts';

async function run(c: ParityCase): Promise<{ stdout: string; error: unknown }> {
  const chunks: Uint8Array[] = [];
  const error = await withRunStdout(
    (bytes) => chunks.push(bytes),
    () => runInRifty(c),
  ).then(
    () => null,
    (e: unknown) => e,
  );
  return { stdout: Buffer.concat(chunks).toString('utf8'), error };
}
const seeded = (code: string): ParityCase => ({ code, stdin: [] });

describe('withRunStdout: what a failed run printed', () => {
  // Past the 1 s drain cap, after one printed line.
  const late = "console.log('early'); setTimeout(() => console.log('late'), 1500);";
  it('the drain cap, in the current realm', async () => {
    const r = await run({ code: late });
    expect(String(r.error)).toMatch(/keepalive drain cap \(1000ms\)/);
    expect(r.stdout).toBe('early\n');
  });
  it('the drain cap, out of the seeded process Worker', async () => {
    const r = await run(seeded(late));
    expect(String(r.error)).toMatch(/keepalive drain cap \(1000ms\)/);
    expect(r.stdout).toBe('early\n');
  });
  // A thrown value is never touched: each is a shape a property on the error could not survive.
  it('a frozen Error, current realm', async () => {
    const r = await run({
      code: "console.log('early'); throw Object.freeze(new Error('frozen'));",
    });
    expect(String(r.error)).toBe('Error: frozen');
    expect(Object.isFrozen(r.error)).toBe(true);
    expect(r.stdout).toBe('early\n');
  });
  it('a frozen Error, seeded process', async () => {
    const r = await run(seeded("console.log('early'); throw Object.freeze(new Error('frozen'));"));
    expect(String(r.error)).toBe('Error: frozen');
    expect(r.stdout).toBe('early\n');
  });
  it('a primitive, current realm', async () => {
    const r = await run({ code: "console.log('early'); throw 'primitive';" });
    expect(r.error).toBe('primitive');
    expect(r.stdout).toBe('early\n');
  });
  it('a primitive, seeded process', async () => {
    const r = await run(seeded("console.log('early'); throw 'primitive';"));
    expect(String(r.error)).toMatch(/primitive/);
    expect(r.stdout).toBe('early\n');
  });
  for (const [how, schedule] of [
    ['a timer', 'setTimeout'],
    ['a microtask', 'queueMicrotask'],
  ] as const) {
    it(`a throw out of ${how}, seeded process`, async () => {
      const r = await run(
        seeded(`console.log('early'); ${schedule}(() => { throw new Error('late'); });`),
      );
      expect(String(r.error)).toBe('Error: late');
      expect(r.stdout).toBe('early\n');
    });
  }
  it('an Error with its own riftyStdout, seeded process and current realm', async () => {
    const code =
      "console.log('early'); throw Object.assign(new Error('own'), { riftyStdout: 'not this' });";
    expect((await run({ code })).stdout).toBe('early\n');
    expect((await run(seeded(code))).stdout).toBe('early\n');
  });
  it('a run that succeeds', async () => {
    const r = await run(seeded("console.log('whole');"));
    expect(r.error).toBeNull();
    expect(r.stdout).toBe('whole\n');
  });
});
