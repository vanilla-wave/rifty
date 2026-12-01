/**
 * `node:stream` over the guest's objects that carry members of Node's names without its state (unit 8c-i,
 * `isolate-guest/src/guest/stream-members.ts`): each object × each state of its life × each operation,
 * against live Node. A member's value alone proves nothing: the core concludes from it (PR #516's review
 * round 1, B1: a true `writable === false` at `end()` made `finished` succeed before the bytes landed).
 *
 * `stream-lifecycle.json` holds each cell that is not Node's: Node's line, main's (recorded at
 * `0c56bb4d6`, whose guest ran rifty's hand-written streams) and the guest's; `forbidden` names an outcome no
 * cell may have and `lost` a cell main had right, both computed here, so one more of either is red:
 * - `false success`: success where Node errors; `early success`: success before the file holds what it
 *   holds at the end, where Node's callback comes after; `hang`: the operation is pending when the
 *   process has run out of work, where Node's settles.
 * Owners: `fs.WriteStream` 9-i (Node's class in the isolate; `runtime-js/fs-write-stream-node-source`),
 * the stdio objects `runtime-js/process-stdio-writable-end-surface`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import recorded from './stream-lifecycle.json' with { type: 'json' };

interface Pin {
  readonly node: string;
  readonly main: string;
  readonly here: string;
  readonly forbidden?: string;
  readonly lost?: boolean;
}
const pins = recorded as Readonly<Record<string, Pin>>;
const FIXTURE = fileURLToPath(
  new URL('./fixtures/stream-core/stream-lifecycle.cjs', import.meta.url),
);
const text = readFileSync(FIXTURE, 'utf8');
type Cell = readonly [op: string, object: string, state: string];
const CELLS = JSON.parse(
  spawnSync(process.execPath, [FIXTURE, 'list'], { encoding: 'utf8' }).stdout,
) as Cell[];
const key = (cell: Cell): string => cell.join(' ');

/**
 * The `fs.WriteStream` cells of one operation together (equal to alone: 40 runs on each side), the others
 * alone: a stdio object's state is the process's own, and an uncaught throw is nobody's.
 */
const alone = ([op, object]: Cell): boolean =>
  object !== 'fs.WriteStream' || op === 'writableToWeb';
const groups: Cell[][] = CELLS.filter(alone).map((cell) => [cell]);
for (const op of new Set(CELLS.filter((cell) => !alone(cell)).map((cell) => cell[0])))
  groups.push(CELLS.filter((cell) => cell[0] === op && !alone(cell)));
/**
 * Node's pool has the write or not when these call back: `landed` and `early` are both Node's (4 columns, 2
 * with one busy pool thread, 2026-12-01; no other cell of 1956 differed between them).
 */
const RACES = new Set([
  'composeWrite fs.WriteStream opened',
  'pairWrite fs.WriteStream opened',
  'pipelineNoEnd fs.WriteStream endedDrained',
  'pipelineNoEnd fs.WriteStream endedOpen',
  'pipelineNoEnd fs.WriteStream opened',
]);

const lines = (output: string): [string, string][] =>
  [...output.matchAll(/@@(\S+ \S+ \S+) => (.*)/g)].map((m) => [m[1] as string, m[2] as string]);

function inNode(args: string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'stream-lifecycle-'));
  return new Promise((done) => {
    const child = spawn(process.execPath, [FIXTURE, ...args], { cwd: dir, env: {}, stdio: 'pipe' });
    let out = '';
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (d) => {
        out += `${d}`;
      });
    child.stdin.end();
    child.on('close', () => {
      rmSync(dir, { recursive: true, force: true });
      done(out);
    });
  });
}
async function inIsolate(args: string[]): Promise<string> {
  const sb = await createSandbox();
  try {
    await sb.writeFile('main.cjs', text);
    const r = await sb.exec('main.cjs', { args, timeoutMs: 20_000 });
    return `${r.stdout}\n${r.stderr}`;
  } finally {
    await sb.destroy();
  }
}

const outcome = (line: string): string => line.replace(/ (?:landed|early)(?= |$)/, '');
const success = (line: string): boolean => /^(?:cb (?:undefined|null)|ok)(?: |$)/.test(line);
const pending = (line: string): boolean => line.startsWith('does not settle');
const early = (line: string): boolean => / early(?: |$)/.test(line);
function forbidden(cell: string, node: string, here: string): string | undefined {
  if (pending(here)) return pending(node) ? undefined : 'hang';
  if (!success(here)) return undefined;
  if (!success(node)) return 'false success';
  return early(here) && !early(node) && !RACES.has(cell) ? 'early success' : undefined;
}
/** Where Node's own callback comes before the bytes, the guest's may come after. */
const equal = (cell: string, node: string, here: string): boolean =>
  node === here || ((early(node) || RACES.has(cell)) && outcome(node) === outcome(here));

/** Every forbidden and lost pin, so that one added by hand shows here too. */
const COUNTS: Readonly<Record<string, number>> = {
  // 14 of the 32 main has too; 10 of the rest, and 2 of the 7 hangs: rifty's stream has finished by then,
  // and Node's `finished` state gives the same.
  'fs.WriteStream false success': 32,
  'fs.WriteStream hang': 7,
  // The guest set `writable` / `readable` to false itself, then composed the object.
  'process.stdout hang': 3,
  'process.stderr hang': 3,
  // 4 of them as above; 3 (`finished` while reading: the isolate has no stdin to end) main has too.
  'process.stdin hang': 7,
  // `Duplex.from({ readable: process.stdin, writable })`: main constructs it, here its pull API's gap throws.
  'process.stdin lost': 20,
};

const node = new Map<string, string>();
const here = new Map<string, string>();
beforeAll(async () => {
  const left = groups.flatMap((group) => [
    { run: inNode, args: group.flat(), into: node },
    { run: inIsolate, args: group.flat(), into: here },
  ]);
  const work = async (): Promise<void> => {
    for (let job = left.shift(); job !== undefined; job = left.shift())
      for (const [cell, line] of lines(await job.run(job.args))) job.into.set(cell, line);
  };
  // Several at once only where that starves no other file of the job.
  await Promise.all(Array.from({ length: availableParallelism() >= 16 ? 8 : 2 }, work));
}, 600_000);

describe('node:stream over each of them, in each state of its life', () => {
  it('has its cells, and no pin without one', () => {
    expect(CELLS).toHaveLength(1956);
    const cells = new Set(CELLS.map(key));
    expect(Object.keys(pins).filter((k) => !cells.has(k))).toEqual([]);
  });
  for (const [object, count] of [
    ['fs.WriteStream', 1044],
    ['process.stdout', 360],
    ['process.stderr', 360],
    ['process.stdin', 192],
  ] as const) {
    const cells = CELLS.filter((cell) => cell[1] === object);
    it(`${object}: ${count} cells equal live Node or their pin`, () => {
      expect(cells).toHaveLength(count);
      const differ: Record<string, unknown> = {};
      for (const cell of cells.map(key)) {
        const n = node.get(cell) ?? 'no line';
        const h = here.get(cell) ?? 'no line';
        const pin = pins[cell];
        if (
          pin === undefined
            ? equal(cell, n, h)
            : outcome(n) === outcome(pin.node) && h === pin.here && !equal(cell, n, h)
        )
          continue;
        differ[cell] = { node: n, here: h, pin };
      }
      expect(differ).toEqual({});
    });
  }
  it('no cell has a forbidden outcome, or loses what main had, but the pinned', () => {
    const now: Record<string, string> = {};
    const pinned: Record<string, string> = {};
    for (const cell of CELLS.map(key)) {
      const token = forbidden(cell, node.get(cell) ?? '', here.get(cell) ?? '');
      if (token !== undefined) now[cell] = token;
      if (pins[cell]?.forbidden !== undefined) pinned[cell] = pins[cell].forbidden;
    }
    expect(now).toEqual(pinned);
    for (const [cell, pin] of Object.entries(pins))
      expect([cell, pin.lost === true]).toEqual([cell, equal(cell, pin.node, pin.main)]);
    const counts: Record<string, number> = {};
    for (const [cell, pin] of Object.entries(pins)) {
      const object = cell.split(' ')[1];
      for (const token of [pin.forbidden, pin.lost ? 'lost' : undefined])
        if (token !== undefined)
          counts[`${object} ${token}`] = (counts[`${object} ${token}`] ?? 0) + 1;
    }
    expect(counts).toEqual(COUNTS);
  });
});
