/**
 * ADR-0529's hold in the guest, observed as accounting: under a manual clock
 * (`manual-clock-driver.mjs`) every armed timer fires at the next round, so a delay keeps
 * nothing alive. A pending compile must keep the run going round after round (a ref taken at
 * the call), and the run must end within the drain's two idle rounds after the last settle (the
 * ref released there); a leaked ref never ends (test timeout).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const WORKSPACE_IVM = dirname(
  createRequire(join(PACKAGE_DIR, '../isolate-host/package.json')).resolve(
    'isolated-vm/package.json',
  ),
);
const GEN = readFileSync(
  join(PACKAGE_DIR, '../isolate-host/tests/fixtures/wasm/module-bytes.cjs'),
  'utf8',
);
const BIG = 'moduleBytes({ functions: 4000, adds: 1000 })';
const TINY = 'moduleBytes({ functions: 1, adds: 1 })';

interface Run {
  readonly stdout: string;
  readonly exitCode: number;
  readonly fires: number;
  readonly firesAfterLastLine: number;
}
function drive(codes: readonly string[]): Run[] {
  const out = execFileSync(
    process.execPath,
    ['--no-node-snapshot', join(PACKAGE_DIR, 'tests/manual-clock-driver.mjs'), WORKSPACE_IVM],
    { input: JSON.stringify(codes.map((c) => `${GEN}\n${c}`)), encoding: 'utf8', timeout: 60_000 },
  );
  return out
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Run);
}

describe('a pending WebAssembly compile holds one ref, released at settle (ADR-0529)', () => {
  it('a delay keeps nothing alive under the manual clock (control)', () => {
    const [timer] = drive(["setTimeout(() => console.log('t'), 2500);"]);
    expect(timer).toMatchObject({ stdout: 't\n', exitCode: 0 });
    // A 2500 ms timer fires at the next round: no wall clock.
    expect(timer?.fires).toBeLessThanOrEqual(5);
  });

  for (const [label, code, stdout] of [
    [
      'compile(bytes)',
      `WebAssembly.compile(${BIG}).then(() => console.log('settled'));`,
      'settled\n',
    ],
    [
      'instantiate(bytes, {}) rejected',
      'WebAssembly.instantiate(moduleBytes({ functions: 4000, adds: 1000, imports: true }), {}).catch((e) => console.log(e.name));',
      'TypeError\n',
    ],
    [
      'two compiles: the run ends after the last',
      `WebAssembly.compile(${BIG}).then(() => console.log('big')); WebAssembly.compile(${TINY}).then(() => console.log('tiny'));`,
      'big\ntiny\n',
    ],
  ] as const) {
    it(label, () => {
      const [run] = drive([code]);
      // Lines sorted: which of two compiles settles first is the engine's.
      const lines = (run?.stdout ?? '').split('\n').filter(Boolean).sort().join('\n');
      expect({ lines: `${lines}\n`, exitCode: run?.exitCode }).toEqual({
        lines: stdout,
        exitCode: 0,
      });
      // Ended by the drain's idle rounds once the last ref went, not by anything later.
      expect(run?.firesAfterLastLine).toBeLessThanOrEqual(2);
      // Alive past the idle rounds while the compile was pending.
      expect((run?.fires ?? 0) - (run?.firesAfterLastLine ?? 0)).toBeGreaterThan(2);
    });
  }
});
