/**
 * The connect-option boundary matrix (`connect-boundary-matrix.ts`) on Node and
 * on rifty. Node runs each batch twice; a cell whose Node log differs between
 * runs is listed, not judged. Every other cell is Node's answer exactly, or a
 * loud `NotImplementedError` naming the cell's key (`refused`), or a sample rifty
 * cannot build (`DECLARED`; one matching Node is stale); anything else is red. `RIFTY_MATRIX_REPORT=<file>` writes every cell's logs and verdict as JSON.
 */
import { writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import { type Cell, matrixProgram, parseCells, serverHandler } from './agent-matrix.ts';
import { DECLARED, boundaryCells, cellKey, refusesKey } from './connect-boundary-matrix.ts';
import { makeCa } from './test-tls-ca.ts';

const NODE_RUNS = 2;
const BATCH = 60;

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

const program = (batch: readonly Cell[]) => ({
  kind: 'http' as const,
  code: matrixProgram(batch, batch[0]?.route === 'egress' ? egress : null, dead),
  drainCapMs: 60_000,
});

describe('connect-option boundary matrix: rifty against Node 24', () => {
  it('every key × value × placement is Node or refused by name', async () => {
    const ca = makeCa('rifty boundary CA');
    const leaf = ca.leaf(['example.com']);
    const cells = boundaryCells({ ca: ca.certPem, cert: leaf.certPem, key: leaf.keyPem });
    const node: Map<string, string>[] = Array.from({ length: NODE_RUNS }, () => new Map());
    const rifty = new Map<string, string>();
    for (const batch of batches(cells)) {
      const [runs, own] = await Promise.all([
        Promise.all(node.map(() => runInNode(program(batch), { timeoutMs: 300_000 }))),
        runInRifty(program(batch)).catch((err: Error) => `(rifty run failed: ${err.message})`),
      ]);
      runs.forEach((out, i) => {
        for (const [id, log] of parseCells(out)) node[i]?.set(id, log);
      });
      const parsed = parseCells(own);
      for (const c of batch)
        rifty.set(c.id, parsed.get(c.id) ?? (own.startsWith('(') ? own : '(none)'));
    }
    const missing = cells.map((c) => c.id).filter((id) => node.some((run) => !run.has(id)));
    const unstable: string[] = [];
    const rows: { id: string; node: string; rifty: string; verdict: string }[] = [];
    for (const { id } of cells) {
      const answers = new Set(node.map((run) => run.get(id) ?? '(none)'));
      if (answers.size > 1) {
        unstable.push(id);
        continue;
      }
      const n = [...answers][0] as string;
      const r = rifty.get(id) ?? '(none)';
      const declared = DECLARED[id];
      const verdict = declared
        ? r === n
          ? 'stale'
          : r === declared.rifty
            ? 'declared'
            : 'red'
        : r === n
          ? 'equal'
          : refusesKey(r, cellKey(id))
            ? 'refused'
            : 'red';
      rows.push({ id, node: n, rifty: r, verdict });
    }
    const red = rows.filter((r) => r.verdict === 'red' || r.verdict === 'stale');
    const count = (v: string): number => rows.filter((r) => r.verdict === v).length;
    console.info(
      `boundary: ${cells.length} cells, equal ${count('equal')}, refused ${count('refused')}, declared ${count('declared')}, red ${red.length}, unstable ${unstable.length}`,
    );
    if (process.env.RIFTY_MATRIX_REPORT)
      writeFileSync(
        process.env.RIFTY_MATRIX_REPORT,
        JSON.stringify({ unstable, missing, red, rows }, null, 2),
      );
    expect(missing).toEqual([]);
    expect(red).toEqual([]);
  }, 1_800_000);
});
