/**
 * Unit 9-i: an fs stream interrupted midway — who waits for it × what interrupts × at which moment of its own life ×
 * `emitClose`/`autoClose` (`fixtures/fs-streams/midway.cjs`, whose header says how each list was derived from Node's
 * `end-of-stream.js`, `pipeline.js`, `destroy.js`, `add-abort-signal.js` and `fs/streams.js`). One live Node run is the oracle:
 * no clock decides a cell (two ordinary runs and one with a busy pool thread gave the same 22 264 cells, 2026-12-06).
 * A cell is Node's, or it is listed in `fs-stream-midway-ticks.json` and is what live Node gives with rifty's tick order
 * (`fixtures/rifty-ticks.cjs`, run here): `runtime-js/next-tick-order-as-node`. None of those is a hang or a false success.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import listed from './fs-stream-midway-ticks.json' with { type: 'json' };
import { nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, 'fixtures/fs-streams/midway.cjs');
const RIFTY_TICKS = join(here, 'fixtures/rifty-ticks.cjs');
const TEXT = readFileSync(FIXTURE, 'utf8');
/** The guest's turns with nothing seen that end a cell (6 sufficed, 2026-12-06). */
const TURNS = '12';
const TICK = 'runtime-js/next-tick-order-as-node';
const test = availableParallelism() >= 16 ? it.concurrent : it;

const rows = (stdout: string): Map<string, string> =>
  new Map(
    stdout.split('\n').flatMap((line): [string, string][] => {
      const at = line.indexOf(' => ');
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 4)]];
    }),
  );
async function inNode(args: readonly string[], preload: readonly string[] = []): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'fs-midway-'));
  try {
    const r = await nodeRun([...preload.flatMap((p) => ['-r', p]), FIXTURE, ...args], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin' },
      // `list` runs at collection, under no row's bound.
      timeout: 120_000,
    });
    expect([r.status, r.stderr]).toEqual([0, '']);
    return r.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** A success Node does not report, or none where Node's settles: by each waiter's own label. */
function forbidden(node: string, guest: string): string[] {
  const settled = (v: string) =>
    new Map(
      [...v.matchAll(/(?:^|[ ,])(\w+) (cb|resolves|rejects) ?([A-Z_]+|ok)?/g)].map((m) => [
        m[1],
        m[2] === 'resolves' || (m[2] === 'cb' && m[3] === 'ok'),
      ]),
    );
  const [n, h] = [settled(node), settled(guest)];
  return [...n].flatMap(([label, ok]) =>
    !h.has(label) ? [`HANG ${label}`] : h.get(label) && !ok ? [`FALSE SUCCESS ${label}`] : [],
  );
}

const shape = JSON.parse(await inNode(['list'])) as Record<string, string[]>;
const TICKED = new Set(listed);
describe('an fs stream interrupted midway', () => {
  it('has its waiters and its listed cells', () => {
    expect(Object.entries(shape).map(([k, w]) => [k, w.length])).toEqual([
      ['fs.WriteStream', 21],
      ['fs.ReadStream', 26],
    ]);
    expect(TICKED.size).toBe(110);
  });
  for (const [object, waiters] of Object.entries(shape))
    for (const waiter of waiters)
      test(`${object} ${waiter}`, { timeout: 180_000 }, async () => {
        const node = rows(await inNode([object, waiter]));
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
        const mine = [...TICKED].filter((cell) => cell.startsWith(`${object} ${waiter} `));
        const ticks =
          mine.length === 0 ? new Map() : rows(await inNode([object, waiter], [RIFTY_TICKS]));
        const differ: string[] = [];
        for (const [row, value] of node) {
          const g = guest.get(row) as string;
          if (g === value) continue;
          const cell = `${object} ${waiter} ${row}`;
          differ.push(cell);
          expect({ cell, guest: g, owner: TICK }).toEqual({
            cell,
            guest: ticks.get(row),
            owner: TICK,
          });
          expect(forbidden(value, g), cell).toEqual([]);
        }
        expect(differ.sort()).toEqual(mine.sort());
      });
});
