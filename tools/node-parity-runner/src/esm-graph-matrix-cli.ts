/**
 * `pnpm -s test:esm-graph-matrix [--shape <name>] [--json <file>] [--node-cache <file>]`: runs the ESM graph outcome
 * matrix (`esm-graph-matrix.ts`) on Node (twice) and on rifty; prints counts, Node-unstable
 * groups (excluded) and red cells. `RIFTY_LOADER` = path of another `module-loader/loader.ts`
 * (e.g. main's), to count its red cells.
 */
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import {
  type Cell,
  OP_TIMEOUT_MS,
  SHAPES,
  cellSignature,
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
 * Groups rifty answers differently, on purpose of record: after a failed link Node keeps the jobs
 * whose own link finished (an ancestor still on the stack counted as fine) and a later import
 * skips them. Backlog runtime-js/esm-module-job-graph-parity residual 7.
 */
const DECLARED = new Set([
  'cycle [b:missing,c:missing]',
  'cycle [b:missing,d:syntax]',
  'cycle [b:missing,d:missing]',
  'cycle+require-a [b:missing,d:syntax]',
  'cycle+require-a [b:missing,d:missing]',
]);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function runCellInRifty(createModuleLoader: CreateModuleLoader, cell: Cell): Promise<string> {
  const ext = cell.sync ? 'mjs' : 'ts';
  const vfs = new MemoryFsSync();
  const fixture: Record<string, string> = { '/work/package.json': '{"type":"module"}' };
  for (const [name, source] of Object.entries(cellSources(cell, ext)))
    fixture[`/work/${name}`] = source;
  vfs.loadFixture(fixture);
  const loader = createModuleLoader(vfs, {
    cwd: '/work',
    transformSource: async ({ source, id }) => {
      const delay = cell.delays[id.replace(/^\/work\/|\.ts$/g, '')] ?? 0;
      if (delay) await sleep(delay);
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
        op.mods.map((m) => settle(loader.import(`./${m}.${ext}`, '/work/main.mjs'))),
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
  // Cached answers are keyed by cell signature; any cell missing from the cache reruns Node.
  const cached =
    nodeCache && existsSync(nodeCache)
      ? (JSON.parse(readFileSync(nodeCache, 'utf8')) as [string, string][][]).map(
          (run) => new Map(run),
        )
      : undefined;
  const complete = cached?.every((run) => cells.every((cell) => run.has(cellSignature(cell))));
  const nodeRuns: Map<number, string>[] = complete
    ? (cached ?? []).map(
        (run) => new Map(cells.map((cell) => [cell.id, run.get(cellSignature(cell)) as string])),
      )
    : [];
  const groups = new Map<string, Cell[]>();
  for (const cell of cells)
    groups.set(groupKey(cell), [...(groups.get(groupKey(cell)) ?? []), cell]);
  for (let run = nodeRuns.length; run < 2; run++) {
    const answers = new Map<number, string>();
    // One process per group: Node 24.16.0 aborts in some (V8 `Module::Evaluate` check failed),
    // which marks the whole group, not its neighbours.
    const pending = [...groups.values()];
    await Promise.all(
      Array.from({ length: NODE_PROCESSES }, async () => {
        for (let members = pending.shift(); members; members = pending.shift()) {
          // Any failure but Node's own abort rejects here and fails the run.
          const result = await runCellsInNode(node, members, !members[0]?.sync);
          for (const cell of members) {
            const answer = result.get(cell.id);
            if (answer === undefined)
              throw new Error(`Node gave no answer for ${cellSignature(cell)}`);
            answers.set(cell.id, answer);
          }
        }
      }),
    );
    nodeRuns.push(answers);
  }
  if (nodeCache && !complete) {
    const bySignature = nodeRuns.map((run) =>
      cells.map((cell) => [cellSignature(cell), run.get(cell.id)]),
    );
    await writeFile(nodeCache, JSON.stringify(bySignature));
  }
  const createModuleLoader = await loadRifty();
  // A guest's unhandled rejection the loader leaked: a run failure, not a crash of this runner.
  const unhandled: string[] = [];
  process.on('unhandledRejection', (error: unknown) =>
    unhandled.push(String((error as Error)?.message)),
  );
  const rifty = await pooled(cells, (cell) => runCellInRifty(createModuleLoader, cell));

  // A group (shape × failures) is trusted when Node answers it the same in every order and run,
  // without failing inside Node itself.
  const unstable: string[] = [];
  const red: { group: string; delays: string; node: string; rifty: string }[] = [];
  let trusted = 0;
  for (const [key, members] of groups) {
    const answers = new Set(members.flatMap((c) => nodeRuns.map((r) => r.get(c.id))));
    // Node's own internal assertion or abort is a Node bug, not an answer to match.
    const broken = [...answers].some((a) => !a || /=other:|NODE-CRASH/.test(a));
    if (answers.size !== 1 || broken) {
      unstable.push(`${key}: ${[...answers].join(' | ')}`);
      continue;
    }
    const expected = [...answers][0] as string;
    for (const cell of members) {
      trusted++;
      const got = rifty[cell.id] as string;
      if (got !== expected) {
        red.push({ group: key, delays: JSON.stringify(cell.delays), node: expected, rifty: got });
      }
    }
  }
  const redGroups = new Map<string, typeof red>();
  for (const r of red) redGroups.set(r.group, [...(redGroups.get(r.group) ?? []), r]);
  const stale = [...DECLARED].filter((key) => groups.has(key) && !redGroups.has(key));
  const undeclared = [...redGroups.keys()].filter((key) => !DECLARED.has(key));
  console.log(`cells ${cells.length}, trusted ${trusted}, Node-unstable groups ${unstable.length}`);
  for (const u of unstable) console.log(`  unstable ${u}`);
  console.log(
    `red cells ${red.length} in ${redGroups.size} groups, ${undeclared.length} undeclared`,
  );
  for (const [key, rows] of redGroups) {
    const first = rows[0];
    if (!first) continue;
    const tag = DECLARED.has(key) ? 'declared' : 'RED';
    console.log(
      `  ${tag} ${key} ×${rows.length} e.g. ${first.delays}\n    node  ${first.node}\n    rifty ${first.rifty}`,
    );
  }
  for (const key of stale) console.log(`  STALE declared group now matches Node: ${key}`);
  if (unhandled.length > 0) console.log(`unhandled rejections in rifty ${unhandled.length}`);
  if (jsonOut)
    await writeFile(
      jsonOut,
      JSON.stringify({ cells: cells.length, trusted, unstable, red }, null, 1),
    );
  const ok = undeclared.length === 0 && stale.length === 0 && unhandled.length === 0;
  process.exit(ok ? 0 : 1);
}

await main();
