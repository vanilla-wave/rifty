/**
 * The client teardown matrix (`client-teardown-matrix.ts`) run on Node and on
 * rifty. Node runs it {@link NODE_RUNS} times concurrently first, each run
 * against its own server: a cell whose Node log differs between those runs has
 * no stable answer and is listed, not judged. Every other cell, its late events
 * (after its log was read, its own teardown included: `<id>#late`) and each
 * program's uncaught errors after its cells were read must match Node, or differ
 * exactly as `client-teardown-matrix.declared.ts` declares (a declared cell that
 * now matches fails too: the declaration is stale).
 * `RIFTY_MATRIX_REPORT=<file>` writes the full comparison as JSON.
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
  LATE,
  ORPHAN,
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

interface Host {
  readonly server: Server;
  readonly held: (() => void)[];
  readonly egress: string;
}

/** One per Node run (`/kill`, `/release` and held responses are a run's own); rifty takes the first. */
const hosts: Host[] = [];

beforeAll(async () => {
  for (let i = 0; i < NODE_RUNS; i++) {
    const held: (() => void)[] = [];
    // The guest's own handler: both routes answer alike.
    const server = createServer(serverHandler(held, new Map()) as never);
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('server has no port');
    hosts.push({ server, held, egress: `${hostAddress()}:${address.port}` });
  }
});

afterAll(async () => {
  for (const { server, held } of hosts) {
    for (const end of held.splice(0)) end();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function batches(cells: readonly Cell[]): Cell[][] {
  const out: Cell[][] = [];
  for (const route of ['egress', 'loopback'] as const) {
    const own = cells.filter((c) => c.route === route);
    for (let i = 0; i < own.length; i += BATCH) out.push(own.slice(i, i + BATCH));
  }
  return out;
}

function program(
  batch: readonly Cell[],
  host: Host,
): { kind: 'http'; code: string; drainCapMs: number } {
  const route = batch[0]?.route;
  return {
    kind: 'http',
    code: matrixProgram(batch, route === 'egress' ? host.egress : null),
    drainCapMs: batch.length * 600 + 2_000,
  };
}

/** A batch's errors thrown after its cells were read: one key per batch. */
function orphanKey(batch: readonly Cell[]): string {
  return `${ORPHAN} after ${batch[0]?.id}`;
}

function collect(out: Map<string, string>, batch: readonly Cell[], stdout: string): void {
  for (const [id, log] of parseCells(stdout)) out.set(id === ORPHAN ? orphanKey(batch) : id, log);
}

async function runNode(cells: readonly Cell[], host: Host): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const batch of batches(cells))
    collect(out, batch, await runInNode(program(batch, host), { timeoutMs: 120_000 }));
  return out;
}

async function runRifty(cells: readonly Cell[], host: Host): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const batch of batches(cells)) {
    try {
      collect(out, batch, await runInRifty(program(batch, host)));
    } catch (err) {
      // A realm that hangs or throws fails its cells, which the report shows.
      for (const id of [...batch.flatMap((c) => [c.id, c.id + LATE]), orphanKey(batch)])
        if (!out.has(id)) out.set(id, `(rifty run failed: ${(err as Error).message})`);
    }
  }
  return out;
}

describe('client teardown matrix: rifty against Node 24', () => {
  it('every cell with a stable Node answer matches it or is declared', async () => {
    const cells = matrixCells();
    const ids = [...cells.flatMap((c) => [c.id, c.id + LATE]), ...batches(cells).map(orphanKey)];
    const nodeRuns = await Promise.all(hosts.map((host) => runNode(cells, host)));
    const rifty = await runRifty(cells, hosts[0] as Host);
    // Every Node run answers every cell: a missing answer is a harness failure, never a match.
    const missing = ids.filter((id) => nodeRuns.some((run) => !run.has(id)));
    const unstable: string[] = [];
    const red: { id: string; node: string; rifty: string; declared?: string }[] = [];
    for (const id of ids) {
      const answers = new Set(nodeRuns.map((run) => run.get(id)));
      if (answers.size > 1) {
        unstable.push(id);
        continue;
      }
      const node = [...answers][0] as string;
      const got = rifty.get(id) ?? '(missing)';
      const declared = DECLARED.get(id);
      if (got !== node) red.push({ id, node, rifty: got, declared: declared?.rifty(node, id) });
    }
    const report = { cells: ids.length, missing, unstable, red };
    // Excluded, not judged: printed so a run that stops comparing cells is seen in its log.
    if (unstable.length > 0)
      console.warn(`Node-unstable, not compared (${unstable.length}):\n${unstable.join('\n')}`);
    if (process.env.RIFTY_MATRIX_REPORT)
      writeFileSync(process.env.RIFTY_MATRIX_REPORT, JSON.stringify(report, null, 2));
    // A declared cell differs from Node exactly as declared, nothing else.
    const undeclared = red.filter((r) => r.rifty !== r.declared);
    const stale = [...DECLARED.keys()].filter(
      (id) => !red.some((r) => r.id === id) && !unstable.includes(id),
    );
    expect(missing).toEqual([]);
    expect(undeclared).toEqual([]);
    expect(stale).toEqual([]);
  }, 1_800_000);
});
