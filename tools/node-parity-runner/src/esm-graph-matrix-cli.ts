/**
 * `pnpm -s test:esm-graph-matrix [--shape <name>] [--json <file>] [--node-cache <file>]`: runs the
 * ESM graph outcome matrix (`esm-graph-matrix.ts`) on Node (twice, once per group) and on rifty;
 * prints counts, excluded operations and red cells. `RIFTY_LOADER` = path of another
 * `module-loader/loader.ts` (e.g. main's), to count its red cells.
 */
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import {
  type Cell,
  OP_TIMEOUT_MS,
  SHAPES,
  cellSources,
  generateCells,
  outcomeToken,
  pooled,
  runCellsInNode,
} from './esm-graph-matrix.ts';

type CreateModuleLoader = typeof import('@riftydev/runtime-js/loader').createModuleLoader;

async function loadRifty(): Promise<CreateModuleLoader> {
  const override = process.env.RIFTY_LOADER;
  const mod = (await import(
    override ? pathToFileURL(override).href : '@riftydev/runtime-js/loader'
  )) as { createModuleLoader: CreateModuleLoader };
  return mod.createModuleLoader;
}

const NODE_PROCESSES = 8;

/**
 * Node 24.16.0's own failures (tokens): a cycle re-imported after a failed link or a refused
 * `require()`. An operation from one on is not compared; any other Node failure fails the run.
 */
const NODE_INTERNAL = [
  /=other:ERR_INTERNAL_ASSERTION:/,
  /=other:TypeError:Cannot_read_properties_of_undefined_\(reading_'length'\)$/,
];

/**
 * Groups rifty answers differently in every cell, on purpose of record (red on main too); a cell
 * of one that matches Node fails the run. Node's partial link
 * cache: after a failed link Node keeps the jobs whose own link finished (an ancestor still on
 * the stack counted as fine) and a later import skips them — backlog
 * runtime-js/esm-module-job-graph-parity residual 7 (`diamond-cycle [a:missing,b:missing]` and
 * two `diamond-cycle+require-c` cells: main matches Node there by accident, see the backlog).
 */
const DECLARED = new Set([
  'cycle [a:missing,b:missing]',
  'cycle [b:missing,c:missing]',
  'cycle [b:missing,d:syntax]',
  'cycle [b:missing,d:missing]',
  'diamond-cycle [a:missing,b:missing]',
  'diamond-cycle [b:missing,d:syntax]',
  'diamond-cycle [b:missing,d:missing]',
  'cycle+require-a [a:missing,b:missing]',
  'cycle+require-a [b:missing,c:missing]',
  'cycle+require-a [b:missing,d:syntax]',
  'cycle+require-a [b:missing,d:missing]',
  'cycle+require-b [a:missing,b:missing]',
  'diamond-cycle+require-c [a:missing,b:missing]',
  'diamond-cycle+require-c [b:syntax,c:missing]',
  'diamond-cycle+require-c [b:missing,d:syntax]',
  'diamond-cycle+require-c [b:missing,d:missing]',
]);
/**
 * Cells of a group declared red, the group's others equal to Node; a declared cell that matches
 * fails the run. Residual 5: d's own import() (6 ms) comes before R's graph reaches d (once a is
 * prepared, a > 6 ms), so d evaluates first; Node links R's graph before it.
 */
const DECLARED_CELLS = new Map<string, (delays: Readonly<Record<string, number>>) => boolean>([
  ['diamond+d@6ms [c:tla-throw,d:tla-throw]', (delays) => (delays.a ?? 0) > 6],
]);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A cell's preparation delays and staggered imports on a virtual clock: the earliest due (then
 * the first registered) fires once the cell's work so far has settled (the loader runs on
 * microtasks only), so a cell's completion order is the same under any load.
 */
function virtualClock(): (ms: number) => Promise<void> {
  let now = 0;
  let seq = 0;
  const due: { at: number; seq: number; fire: () => void }[] = [];
  let pumping = false;
  const pump = async (): Promise<void> => {
    pumping = true;
    for (;;) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      due.sort((x, y) => x.at - y.at || x.seq - y.seq);
      const next = due.shift();
      if (!next) break;
      now = next.at;
      next.fire();
    }
    pumping = false;
  };
  return (ms) =>
    new Promise<void>((fire) => {
      due.push({ at: now + ms, seq: seq++, fire });
      if (!pumping) void pump();
    });
}

async function runCellInRifty(createModuleLoader: CreateModuleLoader, cell: Cell): Promise<string> {
  const ext = cell.sync ? 'mjs' : 'ts';
  const vfs = new MemoryFsSync();
  const fixture: Record<string, string> = { '/work/package.json': '{"type":"module"}' };
  for (const [name, source] of Object.entries(cellSources(cell, ext)))
    fixture[`/work/${name}`] = source;
  vfs.loadFixture(fixture);
  const wait = virtualClock();
  const loader = createModuleLoader(vfs, {
    cwd: '/work',
    transformSource: async ({ source, id }) => {
      const delay = cell.delays[id.replace(/^\/work\/|\.ts$/g, '')] ?? 0;
      if (delay) await wait(delay);
      return source;
    },
  });
  const settle = (p: Promise<unknown>): Promise<string> =>
    Promise.race([
      p.then(
        (v) => outcomeToken(undefined, v),
        (e: unknown) => outcomeToken(e),
      ),
      sleep(OP_TIMEOUT_MS).then(() => 'HANG'),
    ]);
  const out: string[] = [];
  for (const op of cell.ops) {
    if (op.kind === 'require') {
      let token: string;
      try {
        token = outcomeToken(undefined, loader.require(`./${op.mod}.${ext}`, '/work/main.cjs'));
      } catch (error) {
        token = outcomeToken(error);
      }
      out.push(`${op.mod}=${token}`);
    } else {
      const tokens = await Promise.all(
        op.mods.map((m, i) => {
          const start = (): Promise<string> =>
            settle(loader.import(`./${m}.${ext}`, '/work/main.mjs'));
          const after = i * (op.stagger ?? 0);
          return after ? wait(after).then(start) : start();
        }),
      );
      op.mods.forEach((m, i) => out.push(`${m}=${tokens[i]}`));
    }
  }
  return out.join(' ');
}

function groupKey(cell: Cell): string {
  const failures = Object.entries(cell.failures)
    .map(([m, f]) => `${m}:${f}`)
    .join(',');
  return `${cell.shape} [${failures || 'none'}]`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shapeFilter = args.includes('--shape') ? args[args.indexOf('--shape') + 1] : undefined;
  const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : undefined;
  const shapes = SHAPES.filter((s) => !shapeFilter || s.name === shapeFilter);
  const cells = generateCells(shapes);
  const node = process.execPath;

  const nodeCache = args.includes('--node-cache')
    ? args[args.indexOf('--node-cache') + 1]
    : undefined;
  const groups = new Map<string, Cell[]>();
  for (const cell of cells)
    groups.set(groupKey(cell), [...(groups.get(groupKey(cell)) ?? []), cell]);
  // Node's answer per group key, per run; a cached run missing any group reruns Node.
  const cached =
    nodeCache && existsSync(nodeCache)
      ? (JSON.parse(readFileSync(nodeCache, 'utf8')) as [string, string][][]).map(
          (run) => new Map(run),
        )
      : undefined;
  const complete = cached?.every((run) => [...groups.keys()].every((key) => run.has(key)));
  const nodeRuns: Map<string, string>[] = complete ? (cached ?? []) : [];
  for (let run = nodeRuns.length; run < 2; run++) {
    const answers = new Map<string, string>();
    // One process per group: Node 24.16.0 aborts in some (V8 `Module::Evaluate` check failed).
    const pending = [...groups.entries()];
    await Promise.all(
      Array.from({ length: NODE_PROCESSES }, async () => {
        for (let next = pending.shift(); next; next = pending.shift()) {
          const [key, members] = next;
          const cell = members[0] as Cell;
          // Any failure but Node's own abort rejects here and fails the run.
          const answer = (await runCellsInNode(node, [cell])).get(cell.id);
          if (answer === undefined) throw new Error(`Node gave no answer for ${key}`);
          for (const token of answer.split(' ')) {
            if (token.includes('=other:') && !NODE_INTERNAL.some((r) => r.test(token)))
              throw new Error(`Node failed unexpectedly in ${key}: ${token}`);
          }
          answers.set(key, answer);
        }
      }),
    );
    nodeRuns.push(answers);
  }
  if (nodeCache && !complete)
    await writeFile(nodeCache, JSON.stringify(nodeRuns.map((r) => [...r])));
  const createModuleLoader = await loadRifty();
  // A guest's unhandled rejection the loader leaked: a run failure, not a crash of this runner.
  const unhandled: string[] = [];
  process.on('unhandledRejection', (error: unknown) =>
    unhandled.push(String((error as Error)?.message)),
  );
  const rifty = await pooled(cells, (cell) => runCellInRifty(createModuleLoader, cell));

  // A group is compared when Node answers it the same in both runs and does not abort; within a
  // cell, operations are compared up to Node's first internal failure.
  const excluded: string[] = [];
  const red: { group: string; delays: string; node: string; rifty: string; declared: boolean }[] =
    [];
  const staleCells: string[] = [];
  let compared = 0;
  let skippedOps = 0;
  for (const [key, members] of groups) {
    const [first, second] = nodeRuns.map((r) => r.get(key) as string);
    if (first !== second || first === 'NODE-CRASH') {
      excluded.push(`${key}: ${first === second ? first : `${first} | ${second}`}`);
      continue;
    }
    const expected = (first as string).split(' ');
    const cut = expected.findIndex((t) => NODE_INTERNAL.some((r) => r.test(t)));
    const valid = cut === -1 ? expected : expected.slice(0, cut);
    for (const cell of members) {
      compared += valid.length;
      skippedOps += expected.length - valid.length;
      const got = (rifty[cell.id] as string).split(' ').slice(0, valid.length).join(' ');
      const declaredCell = DECLARED_CELLS.get(key)?.(cell.delays) === true;
      if (got !== valid.join(' ')) {
        red.push({
          group: key,
          delays: JSON.stringify(cell.delays),
          node: valid.join(' '),
          rifty: got,
          declared: DECLARED.has(key) || declaredCell,
        });
      } else if (declaredCell) staleCells.push(`${key} ${JSON.stringify(cell.delays)}`);
    }
  }
  const redGroups = new Map<string, typeof red>();
  for (const r of red) redGroups.set(r.group, [...(redGroups.get(r.group) ?? []), r]);
  const stale = [
    ...[...DECLARED].filter(
      (key) => groups.has(key) && redGroups.get(key)?.length !== groups.get(key)?.length,
    ),
    ...staleCells,
  ];
  const undeclared = [...redGroups].filter(([, rows]) => rows.some((r) => !r.declared));
  console.log(
    `cells ${cells.length} in ${groups.size} groups; operations compared ${compared}, past a Node internal failure ${skippedOps}; groups excluded ${excluded.length}`,
  );
  for (const u of excluded) console.log(`  excluded ${u}`);
  console.log(
    `red cells ${red.length} in ${redGroups.size} groups, ${undeclared.length} undeclared`,
  );
  for (const [key, rows] of redGroups) {
    const first = rows.find((r) => !r.declared) ?? rows[0];
    if (!first) continue;
    const tag = first.declared ? 'declared' : 'RED';
    console.log(
      `  ${tag} ${key} ×${rows.length} e.g. ${first.delays}\n    node  ${first.node}\n    rifty ${first.rifty}`,
    );
  }
  for (const key of stale) console.log(`  STALE declared cell now equals Node — remove it: ${key}`);
  if (unhandled.length > 0) console.log(`unhandled rejections in rifty ${unhandled.length}`);
  if (jsonOut)
    await writeFile(
      jsonOut,
      JSON.stringify({ cells: cells.length, compared, skippedOps, excluded, red }, null, 1),
    );
  const ok = undeclared.length === 0 && stale.length === 0 && unhandled.length === 0;
  process.exit(ok ? 0 : 1);
}

await main();
