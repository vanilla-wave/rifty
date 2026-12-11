/**
 * The Agent matrix (`agent-matrix.ts`) on Node and on rifty. Node runs each
 * batch {@link NODE_RUNS} times; a cell whose Node log differs between runs is
 * listed, not judged. Every other cell matches Node or differs exactly as
 * `agent-matrix.declared.ts` declares (a declared cell that matches is stale).
 * `RIFTY_MATRIX_REPORT=<file>` writes every cell's Node and rifty log as JSON
 * (`agent-matrix-table.ts` renders reports as the PR table).
 */
import { writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { npmTreeFiles } from '../../src/npm-tree-files.ts';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { expectedRifty } from './agent-matrix.declared.ts';
import {
  type Cell,
  ENUMERATE,
  type Enumerated,
  matrixCells,
  matrixProgram,
  parseCells,
  serverHandler,
} from './agent-matrix.ts';

const NODE_RUNS = 2;
const BATCH = 40;
const AGENTS = new URL('../../fixtures/npm/npm-agents/', import.meta.url);

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces()))
    for (const info of list ?? [])
      if (info.family === 'IPv4' && !info.internal) return info.address;
  throw new Error('no non-loopback IPv4 interface: the egress route needs one');
}

let server: Server;
let egress: string;
let dead: number;

beforeAll(async () => {
  server = createServer(serverHandler(new Map()) as never);
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no port');
  egress = `${hostAddress()}:${address.port}`;
  // A port nothing listens on: listened, then closed.
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '0.0.0.0', resolve));
  dead = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function batches(cells: readonly Cell[]): Cell[][] {
  const out: Cell[][] = [];
  for (const route of ['loopback', 'egress'] as const) {
    const own = cells.filter((c) => c.route === route);
    for (let i = 0; i < own.length; i += BATCH) out.push(own.slice(i, i + BATCH));
  }
  return out;
}

let files: Record<string, string> | undefined;
function program(batch: readonly Cell[]) {
  files ??= npmTreeFiles(AGENTS, 'tree');
  return {
    kind: 'http' as const,
    setup: batch.some((c) => c.packages) ? { files } : undefined,
    code: matrixProgram(batch, batch[0]?.route === 'egress' ? egress : null, dead),
    drainCapMs: 60_000,
  };
}

describe('Agent matrix: rifty against Node 24', () => {
  it('every cell with a stable Node answer matches it or is declared', async () => {
    const names = JSON.parse(await runInNode({ code: ENUMERATE })) as Enumerated;
    const cells = matrixCells(names);
    const node: Map<string, string>[] = Array.from({ length: NODE_RUNS }, () => new Map());
    const rifty = new Map<string, string>();
    for (const batch of batches(cells)) {
      const runs = await Promise.all(
        node.map(() => runInNode(program(batch), { timeoutMs: 180_000 })),
      );
      runs.forEach((out, i) => {
        for (const [id, log] of parseCells(out)) node[i]?.set(id, log);
      });
      try {
        for (const [id, log] of parseCells(await runInRifty(program(batch)))) rifty.set(id, log);
      } catch (err) {
        for (const c of batch)
          if (!rifty.has(c.id)) rifty.set(c.id, `(rifty run failed: ${(err as Error).message})`);
      }
    }
    const ids = [
      ...new Set([
        ...cells.map((c) => c.id),
        ...node.flatMap((m) => [...m.keys()]),
        ...rifty.keys(),
      ]),
    ];
    const missing = ids.filter(
      (id) => node.some((run) => !run.has(id)) && !id.endsWith('#uncaught'),
    );
    const unstable: string[] = [];
    const rows: { id: string; node: string; rifty: string; verdict: string; why?: string }[] = [];
    const red: { id: string; node: string; rifty: string; expected?: string }[] = [];
    const stale: string[] = [];
    for (const id of ids) {
      const answers = new Set(node.map((run) => run.get(id) ?? '(none)'));
      if (answers.size > 1) {
        unstable.push(id);
        continue;
      }
      const n = [...answers][0] as string;
      const r = rifty.get(id) ?? '(none)';
      const declared = expectedRifty(id, n);
      if (declared === undefined) {
        rows.push({ id, node: n, rifty: r, verdict: 'equal' });
        if (r !== n) red.push({ id, node: n, rifty: r });
        continue;
      }
      rows.push({ id, node: n, rifty: r, verdict: declared.verdict, why: declared.why });
      if (r === n) stale.push(id);
      else if (!declared.matches(r))
        red.push({ id, node: n, rifty: r, expected: declared.expected });
    }
    if (unstable.length > 0)
      console.warn(`Node-unstable, not compared (${unstable.length}):\n${unstable.join('\n')}`);
    if (process.env.RIFTY_MATRIX_REPORT)
      writeFileSync(
        process.env.RIFTY_MATRIX_REPORT,
        JSON.stringify({ names, unstable, missing, red, stale, rows }, null, 2),
      );
    expect(missing).toEqual([]);
    expect(red).toEqual([]);
    expect(stale).toEqual([]);
  }, 1_800_000);
});
