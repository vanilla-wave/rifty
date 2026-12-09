/**
 * The client teardown matrix (`client-teardown-matrix.ts`) run on Node and on
 * rifty. Node runs it {@link NODE_RUNS} times concurrently first: a cell whose
 * Node log differs between those runs has no stable answer and is listed, not
 * judged. Every other cell must match Node or be declared in
 * `client-teardown-matrix.declared.ts` (a declared cell that now matches fails
 * too: the declaration is stale). `RIFTY_MATRIX_REPORT=<file>` writes the full
 * comparison as JSON.
 */
import { writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { DECLARED } from './client-teardown-matrix.declared.ts';
import {
  type Cell,
  matrixCells,
  matrixProgram,
  parseCells,
  serverHandler,
} from './client-teardown-matrix.ts';

const NODE_RUNS = 3;
/** Cells per guest program: one rifty realm runs them in order. */
const BATCH = 24;

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  throw new Error('no non-loopback IPv4 interface: the egress route needs one');
}

let server: Server;
let egress: string;
const held: (() => void)[] = [];

beforeAll(async () => {
  // The guest's own handler: both routes answer alike.
  server = createServer(serverHandler(held, new Map()) as never);
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no port');
  egress = `${hostAddress()}:${address.port}`;
});

afterAll(async () => {
  for (const end of held.splice(0)) end();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function batches(cells: readonly Cell[]): Cell[][] {
  const out: Cell[][] = [];
  for (const route of ['egress', 'loopback'] as const) {
    const own = cells.filter((c) => c.route === route);
    for (let i = 0; i < own.length; i += BATCH) out.push(own.slice(i, i + BATCH));
  }
  return out;
}

function program(batch: readonly Cell[]): { kind: 'http'; code: string; drainCapMs: number } {
  const route = batch[0]?.route;
  return {
    kind: 'http',
    code: matrixProgram(batch, route === 'egress' ? egress : null),
    drainCapMs: batch.length * 600 + 2_000,
  };
}

async function runNode(cells: readonly Cell[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const batch of batches(cells)) {
    for (const [id, log] of parseCells(await runInNode(program(batch), { timeoutMs: 120_000 })))
      out.set(id, log);
  }
  return out;
}

async function runRifty(cells: readonly Cell[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const batch of batches(cells)) {
    try {
      for (const [id, log] of parseCells(await runInRifty(program(batch)))) out.set(id, log);
    } catch (err) {
      // A realm that hangs or throws fails its cells, which the report shows.
      for (const cell of batch)
        if (!out.has(cell.id)) out.set(cell.id, `(rifty run failed: ${(err as Error).message})`);
    }
  }
  return out;
}

describe('client teardown matrix: rifty against Node 24', () => {
  it('every cell with a stable Node answer matches it or is declared', async () => {
    const cells = matrixCells();
    const nodeRuns = await Promise.all(Array.from({ length: NODE_RUNS }, () => runNode(cells)));
    const rifty = await runRifty(cells);
    const unstable: string[] = [];
    const red: { id: string; node: string; rifty: string }[] = [];
    for (const cell of cells) {
      const answers = new Set(nodeRuns.map((run) => run.get(cell.id) ?? '(missing)'));
      if (answers.size > 1) {
        unstable.push(cell.id);
        continue;
      }
      const node = [...answers][0] as string;
      const got = rifty.get(cell.id) ?? '(missing)';
      if (got !== node) red.push({ id: cell.id, node, rifty: got });
    }
    const report = { cells: cells.length, unstable, red };
    if (process.env.RIFTY_MATRIX_REPORT)
      writeFileSync(process.env.RIFTY_MATRIX_REPORT, JSON.stringify(report, null, 2));
    const undeclared = red.filter((r) => !DECLARED.has(r.id));
    const stale = [...DECLARED.keys()].filter(
      (id) => !red.some((r) => r.id === id) && !unstable.includes(id),
    );
    expect(undeclared).toEqual([]);
    expect(stale).toEqual([]);
  }, 1_800_000);
});
