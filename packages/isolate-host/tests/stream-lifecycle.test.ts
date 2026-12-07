/**
 * `node:stream` over the guest's process stdio, against live Node with piped stdio: stdout/stderr are the core's
 * streams of Node's pipe shape (`isolate-guest/src/guest/stdio-streams.ts`), stdin rifty's object with Node's
 * `readable` (`stream-members.ts`); each object × each state of its life × each operation. A member's value alone
 * proves nothing: the core concludes from it (PR #516's review round 1, B1: a true `writable === false` at `end()`
 * made `finished` succeed before the bytes landed).
 *
 * `stream-lifecycle.json` holds each cell that is not Node's: Node's line, main's (recorded at
 * `0c56bb4d6`, whose guest ran rifty's hand-written streams) and the guest's; `forbidden` names an outcome no
 * cell may have and `lost` a cell main had right, both computed here, so one more of either is red:
 * - `false success`: success where Node errors; `hang`: the operation is pending when the process has run
 *   out of work, where Node's settles.
 * Owner: `runtime-js/process-stdio-writable-end-surface`; a pin of another has its `owner` (`OWNERS`), and every
 * stdout/stderr pin has one. `fs` streams are Node's own classes (`fs-streams.test.ts`).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import recorded from './stream-lifecycle.json' with { type: 'json' };
import { ended } from './support.ts';

interface Pin {
  readonly node: string;
  readonly main: string;
  readonly here: string;
  readonly forbidden?: string;
  readonly lost?: boolean;
  /** Where it is not the file's owner's: one of `OWNERS`. */
  readonly owner?: string;
}
const pins = recorded as Readonly<Record<string, Pin>>;
/** Owners of pins that are not the file's owner's, and which cells of theirs the pins are. */
const OWNERS: Readonly<Record<string, (op: string, object: string, state: string) => boolean>> = {
  // `fs.closeSync(1)` is EBADF here: the state is not reached.
  'runtime-js/fs-close-of-a-standard-descriptor': (_, object, state) =>
    object !== 'process.stdin' && state === 'closedFd',
  // `Writable.toWeb` meets the guest's `WritableStream` gap.
  'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)': (
    op,
    _,
    state,
  ) => op === 'writableToWeb' && state !== 'closedFd',
  // A tick queued in a promise job runs before later promise jobs: `pipeline` of a generator into a stream whose
  // `writable` the guest cleared misses `eos`'s early callback; a core `Duplex({ readable: false, emitClose: false })`
  // hangs the same (`stream-core.test.ts` «hangs of the tick order»). Main: `TypeError` at the call.
  'runtime-js/next-tick-order-as-node': (op, _, state) =>
    op === 'pipelineGen' && state === 'cleared',
  // The guest cleared stdin's `readable` member, then read or finished a `compose`/`Duplex.from` over it.
  'runtime-js/process-stdin-no-input-never-ends': (_, object, state) =>
    object === 'process.stdin' && state === 'cleared',
};
const FIXTURE = fileURLToPath(
  new URL('./fixtures/stream-core/stream-lifecycle.cjs', import.meta.url),
);
const text = readFileSync(FIXTURE, 'utf8');
type Cell = readonly [op: string, object: string, state: string];
const CELLS = JSON.parse(
  spawnSync(process.execPath, [FIXTURE, 'list'], { encoding: 'utf8' }).stdout,
) as Cell[];
const key = (cell: Cell): string => cell.join(' ');

const lines = (output: string): [string, string][] =>
  [...output.matchAll(/@@(\S+ \S+ \S+) => (.*)/g)].map((m) => [m[1] as string, m[2] as string]);

/** A run's output and how it ended: a killed run prints no line, only its end tells why (#602). */
interface Run {
  readonly out: string;
  readonly end: string;
}
function inNode(args: string[]): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), 'stream-lifecycle-'));
  return new Promise((done) => {
    const child = spawn(process.execPath, [FIXTURE, ...args], { cwd: dir, env: {}, stdio: 'pipe' });
    let out = '';
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (d) => {
        out += `${d}`;
      });
    child.stdin.end();
    child.on('close', (code, signal) => {
      rmSync(dir, { recursive: true, force: true });
      done({ out, end: signal === null ? `exit ${code}` : `signal ${signal}` });
    });
  });
}
async function inIsolate(args: string[]): Promise<Run> {
  const sb = await createSandbox();
  try {
    await sb.writeFile('main.cjs', text);
    const r = await sb.exec('main.cjs', { args, timeoutMs: 20_000 });
    return { out: `${r.stdout}\n${r.stderr}`, end: ended(r) };
  } finally {
    await sb.destroy();
  }
}

/** A failure: to the callback, by rejection or throw, or none yet; anything else is a value the operation gave. */
const failed = (line: string): boolean =>
  /^(?:cb (?!undefined(?: |$)|null(?: |$))|rejects |threw |throws |does not settle|state not reached)/.test(
    line,
  );
const pending = (line: string): boolean => line.startsWith('does not settle');
function forbidden(node: string, here: string): string | undefined {
  if (pending(here)) return pending(node) ? undefined : 'hang';
  return !failed(here) && failed(node) ? 'false success' : undefined;
}
/** One outcome: a callback's success is one, whether it is given `undefined` or `null`. */
const outcome = (line: string): string =>
  line.replace(/^cb (?:undefined|null)(?= |$)/, 'cb success');
/**
 * The isolate's stdin has no input and never ends (`exec` takes none): a cell over an ended stdin is not reached
 * there. One gap, not a cell each: `runtime-js/process-stdin-no-input-never-ends`.
 */
const UNREACHED = (cell: Cell): boolean => cell[1] === 'process.stdin' && cell[2] === 'ended';

/** Every forbidden and lost pin, so that one added by hand shows here too. */
const COUNTS: Readonly<Record<string, number>> = {
  // `OWNERS`: the tick order.
  'process.stdout hang': 1,
  'process.stderr hang': 1,
  // 4 after the guest cleared `readable` (`OWNERS`); 3 (`finished` while reading: the isolate has no stdin to end)
  // main has too.
  'process.stdin hang': 7,
  // `Duplex.from({ readable: process.stdin, writable })`: main constructs it, here its pull API's gap throws.
  'process.stdin lost': 25,
};

const node = new Map<string, string>();
const here = new Map<string, string>();
/** How each cell's process ended. */
const nodeEnds = new Map<string, string>();
const hereEnds = new Map<string, string>();
/** A cell's line, or none with how its run ended. */
const lineOf = (side: Map<string, string>, ends: Map<string, string>, cell: string): string =>
  side.get(cell) ?? `no line (${ends.get(cell) ?? 'not run'})`;
beforeAll(async () => {
  // A cell a process: a stdio object's state is the process's own, and an uncaught throw is nobody's.
  const left = CELLS.flatMap((cell) => [
    { run: inNode, args: [...cell], into: node, ends: nodeEnds },
    { run: inIsolate, args: [...cell], into: here, ends: hereEnds },
  ]);
  const work = async (): Promise<void> => {
    for (let job = left.shift(); job !== undefined; job = left.shift()) {
      const { out, end } = await job.run(job.args);
      job.ends.set(job.args.join(' '), end);
      for (const [cell, line] of lines(out)) job.into.set(cell, line);
    }
  };
  // Several at once only where that starves no other file of the job.
  await Promise.all(Array.from({ length: availableParallelism() >= 16 ? 8 : 2 }, work));
}, 600_000);

describe('node:stream over each of them, in each state of its life', () => {
  it('has its cells, a line of each on both sides, and no pin without one', () => {
    expect(CELLS).toHaveLength(912);
    const cells = new Set(CELLS.map(key));
    expect(Object.keys(pins).filter((k) => !cells.has(k))).toEqual([]);
    const missing = [...cells].flatMap((cell) =>
      (
        [
          ['Node', node, nodeEnds],
          ['here', here, hereEnds],
        ] as const
      )
        .filter(([, side]) => !side.has(cell))
        .map(([name, side, ends]) => `${name}: ${cell} => ${lineOf(side, ends, cell)}`),
    );
    expect(missing).toEqual([]);
    expect([[...node.keys()].sort(), [...here.keys()].sort()]).toEqual([
      [...cells].sort(),
      [...cells].sort(),
    ]);
  });
  it('an ended stdin is reached in Node and not here, in each of its cells', () => {
    const cells = CELLS.filter(UNREACHED).map(key);
    expect(cells).toHaveLength(24);
    for (const cell of cells) {
      // Reached in Node = a line there, and not this one.
      const n = lineOf(node, nodeEnds, cell);
      const reached = node.has(cell) && n !== 'state not reached';
      expect([cell, reached], `Node: ${n}`).toEqual([cell, true]);
      expect([cell, lineOf(here, hereEnds, cell)]).toEqual([cell, 'state not reached']);
    }
    expect(cells.filter((cell) => pins[cell] !== undefined)).toEqual([]);
  });
  for (const [object, count] of [
    ['process.stdout', 360],
    ['process.stderr', 360],
    ['process.stdin', 168],
  ] as const) {
    const cells = CELLS.filter((cell) => cell[1] === object && !UNREACHED(cell));
    it(`${object}: ${count} cells equal live Node or their pin`, () => {
      expect(cells).toHaveLength(count);
      const differ: Record<string, unknown> = {};
      for (const cell of cells.map(key)) {
        const n = lineOf(node, nodeEnds, cell);
        const h = lineOf(here, hereEnds, cell);
        const pin = pins[cell];
        // A missing line equals nothing, not even the other side's.
        const both = node.has(cell) && here.has(cell);
        if (both && (pin === undefined ? n === h : n === pin.node && h === pin.here && n !== h))
          continue;
        differ[cell] = { node: n, here: h, pin };
      }
      expect(differ).toEqual({});
    });
  }
  it('no cell has a forbidden outcome, or loses what main had, but the pinned', () => {
    const now: Record<string, string> = {};
    const pinned: Record<string, string> = {};
    for (const cell of CELLS.filter((c) => !UNREACHED(c)).map(key)) {
      const n = node.get(cell);
      const h = here.get(cell);
      // A missing line is no outcome: neither 'false success' nor a silent pass.
      const token = n === undefined || h === undefined ? 'no line' : forbidden(n, h);
      if (token !== undefined) now[cell] = token;
      if (pins[cell]?.forbidden !== undefined) pinned[cell] = pins[cell].forbidden;
    }
    expect(now).toEqual(pinned);
    for (const [cell, pin] of Object.entries(pins))
      expect([cell, pin.lost === true]).toEqual([cell, outcome(pin.node) === outcome(pin.main)]);
    const counts: Record<string, number> = {};
    for (const [cell, pin] of Object.entries(pins)) {
      const object = cell.split(' ')[1];
      for (const token of [pin.forbidden, pin.lost ? 'lost' : undefined])
        if (token !== undefined)
          counts[`${object} ${token}`] = (counts[`${object} ${token}`] ?? 0) + 1;
    }
    expect(counts).toEqual(COUNTS);
  });
  it('a pin of another owner names one of OWNERS, and every stdout/stderr pin has one', () => {
    const owned = Object.entries(pins).filter(([, pin]) => pin.owner !== undefined);
    const theirs = ([cell, pin]: [string, Pin]): boolean =>
      OWNERS[pin.owner as string]?.(...(cell.split(' ') as [string, string, string])) === true;
    expect(owned.filter((entry) => !theirs(entry))).toEqual([]);
    expect(
      Object.keys(pins).filter((cell) => !cell.includes(' process.stdin ') && !pins[cell]?.owner),
    ).toEqual([]);
    const count = (owner: string): number => owned.filter(([, pin]) => pin.owner === owner).length;
    expect(Object.fromEntries(Object.keys(OWNERS).map((owner) => [owner, count(owner)]))).toEqual({
      'runtime-js/fs-close-of-a-standard-descriptor': 72,
      'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)': 18,
      'runtime-js/next-tick-order-as-node': 2,
      'runtime-js/process-stdin-no-input-never-ends': 4,
    });
  });
});
