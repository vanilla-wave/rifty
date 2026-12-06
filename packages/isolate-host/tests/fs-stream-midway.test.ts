/**
 * Unit 9-i: an fs stream interrupted midway — who waits for it × what interrupts × at which moment of its own life ×
 * `emitClose`/`autoClose` (`fixtures/fs-streams/midway.cjs`, whose header says how each list was derived from Node's
 * `end-of-stream.js`, `pipeline.js`, `destroy.js`, `add-abort-signal.js` and `fs/streams.js`). One live Node run is the oracle:
 * no clock decides a cell (two ordinary runs and one with a busy pool thread gave the same 22 264 cells, 2026-12-06).
 * Every cell is Node's (the 110 of rifty's earlier tick order went with ADR-0587).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, 'fixtures/fs-streams/midway.cjs');
const TEXT = readFileSync(FIXTURE, 'utf8');
/** The guest's turns with nothing seen that end a cell (6 sufficed, 2026-12-06). */
const TURNS = '12';
const test = availableParallelism() >= 16 ? it.concurrent : it;

const rows = (stdout: string): Map<string, string> =>
  new Map(
    stdout.split('\n').flatMap((line): [string, string][] => {
      const at = line.indexOf(' => ');
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 4)]];
    }),
  );
function inNode(args: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'fs-midway-'));
  try {
    const r = spawnSync(process.execPath, [FIXTURE, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
      timeout: 120_000,
    });
    expect([r.status, r.stderr]).toEqual([0, '']);
    return r.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const shape = JSON.parse(inNode(['list'])) as Record<string, string[]>;
describe('an fs stream interrupted midway', () => {
  it('has its waiters', () => {
    expect(Object.entries(shape).map(([k, w]) => [k, w.length])).toEqual([
      ['fs.WriteStream', 21],
      ['fs.ReadStream', 26],
    ]);
  });
  for (const [object, waiters] of Object.entries(shape))
    for (const waiter of waiters)
      test(`${object} ${waiter}`, { timeout: 180_000 }, async () => {
        const node = rows(inNode([object, waiter]));
        const sb = await createSandbox();
        let guest: Map<string, string>;
        try {
          await sb.writeFile('/workspace/midway.cjs', TEXT);
          const r = await sb.exec('midway.cjs', {
            args: [object, waiter, TURNS],
            timeoutMs: 120_000,
          });
          expect([r.exitCode, r.stderr]).toEqual([0, '']);
          guest = rows(r.stdout);
        } finally {
          await sb.destroy();
        }
        expect(node.size).toBeGreaterThan(100);
        expect([...guest.keys()]).toEqual([...node.keys()]);
        const differ = [...node].flatMap(([row, value]) =>
          guest.get(row) === value ? [] : [{ row, node: value, guest: guest.get(row) }],
        );
        expect(differ).toEqual([]);
      });
});
