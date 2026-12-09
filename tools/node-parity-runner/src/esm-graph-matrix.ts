/**
 * ESM graph outcome matrix: graph shapes × failing modules × every completion order of the
 * modules' asynchronous preparations, each cell run on real Node and on rifty's loader. A cell
 * compares the settled value or error of every import()/require() it makes. Node's preparation
 * order is set by a `load` hook delay, rifty's by a `transformSource` delay (the seam where its
 * preparation is asynchronous).
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Failure = 'syntax' | 'missing' | 'tla-throw';
export type Op =
  | { readonly kind: 'import'; readonly mods: readonly string[] }
  | { readonly kind: 'require'; readonly mod: string };

export interface Shape {
  readonly name: string;
  readonly roots: readonly string[];
  readonly edges: Readonly<Record<string, readonly string[]>>;
  /** Non-root modules: the ones that fail and whose preparation is delayed. */
  readonly members: readonly string[];
  /** A require() reaching this member before the roots are imported (no delays: sync). */
  readonly requireFirst?: string;
}

export interface Cell {
  readonly id: number;
  readonly shape: string;
  readonly failures: Readonly<Record<string, Failure>>;
  readonly delays: Readonly<Record<string, number>>;
  /** 'mjs' everywhere for require cells; else Node 'mjs', rifty 'ts' (async transform). */
  readonly sync: boolean;
  readonly ops: readonly Op[];
  readonly edges: Readonly<Record<string, readonly string[]>>;
}

const DIAMOND = { R: ['a', 'b'], a: ['c', 'd'], b: ['c'] };
const CYCLE = { R: ['a'], a: ['b'], b: ['c'], c: ['a', 'd'] };
const DIAMOND_CYCLE = { R: ['a', 'b'], a: ['c', 'd'], b: ['c'], c: ['a'] };

export const SHAPES: readonly Shape[] = [
  {
    name: 'chain',
    roots: ['R'],
    edges: { R: ['a'], a: ['b'], b: ['c'], c: ['d'] },
    members: ['a', 'b', 'c', 'd'],
  },
  { name: 'diamond', roots: ['R'], edges: DIAMOND, members: ['a', 'b', 'c', 'd'] },
  { name: 'cycle', roots: ['R'], edges: CYCLE, members: ['a', 'b', 'c', 'd'] },
  { name: 'diamond-cycle', roots: ['R'], edges: DIAMOND_CYCLE, members: ['a', 'b', 'c', 'd'] },
  {
    name: 'two-roots',
    roots: ['R', 'Q'],
    edges: { R: ['a', 'b'], a: ['c', 'd'], b: ['c'], Q: ['c', 'd'] },
    members: ['a', 'b', 'c', 'd'],
  },
  {
    name: 'cycle+require-a',
    roots: ['R'],
    edges: CYCLE,
    members: ['a', 'b', 'c', 'd'],
    requireFirst: 'a',
  },
  {
    name: 'cycle+require-b',
    roots: ['R'],
    edges: CYCLE,
    members: ['a', 'b', 'c', 'd'],
    requireFirst: 'b',
  },
  {
    // A root another root imports after its own failing dependency: each names its own error.
    name: 'root-in-root',
    roots: ['R', 'Q'],
    edges: { R: ['a', 'c'], a: ['d'], Q: ['b', 'R'] },
    members: ['a', 'b', 'c', 'd'],
  },
  {
    name: 'diamond-cycle+require-c',
    roots: ['R'],
    edges: DIAMOND_CYCLE,
    members: ['a', 'b', 'c', 'd'],
    requireFirst: 'c',
  },
];

const FAILURES: readonly Failure[] = ['syntax', 'missing', 'tla-throw'];
const DELAY_STEP_MS = 4;

function failureAssignments(members: readonly string[]): Record<string, Failure>[] {
  const out: Record<string, Failure>[] = [{}];
  for (let i = 0; i < members.length; i++) {
    for (const f of FAILURES) out.push({ [members[i] as string]: f });
    for (let j = i + 1; j < members.length; j++) {
      for (const f of FAILURES) {
        for (const g of FAILURES)
          out.push({ [members[i] as string]: f, [members[j] as string]: g });
      }
    }
  }
  return out;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

export function generateCells(shapes: readonly Shape[] = SHAPES): Cell[] {
  const cells: Cell[] = [];
  for (const shape of shapes) {
    const sync = shape.requireFirst !== undefined;
    const orders = sync
      ? [shape.members.map(() => 0)]
      : permutations(shape.members.map((_, i) => i * DELAY_STEP_MS));
    const ops: Op[] = [
      ...(shape.requireFirst ? [{ kind: 'require', mod: shape.requireFirst } as const] : []),
      { kind: 'import', mods: shape.roots },
      ...shape.members.map((mod) => ({ kind: 'import', mods: [mod] }) as const),
    ];
    for (const failures of failureAssignments(shape.members)) {
      for (const order of orders) {
        const delays = Object.fromEntries(shape.members.map((m, i) => [m, order[i] ?? 0]));
        cells.push({
          id: cells.length,
          shape: shape.name,
          failures,
          delays,
          sync,
          ops,
          edges: shape.edges,
        });
      }
    }
  }
  return cells;
}

/** The cell's module sources; `ext` is the extension its imports name. */
export function cellSources(cell: Cell, ext: 'mjs' | 'ts'): Record<string, string> {
  const files: Record<string, string> = {};
  const mods = new Set([...Object.keys(cell.edges), ...Object.values(cell.edges).flat()]);
  for (const mod of mods) {
    const lines = (cell.edges[mod] ?? []).map((dep) => `import './${dep}.${ext}';`);
    const failure = cell.failures[mod];
    if (failure === 'missing') lines.push(`import './missing-${mod}.${ext}';`);
    lines.push(`export const v = '${mod}';`);
    // Node names neither file nor position in a SyntaxError: the identifier names the module.
    if (failure === 'syntax') lines.push(`${mod}${mod} ${mod}${mod};`);
    if (failure === 'tla-throw') lines.push('await null;', `throw new Error('${mod}-fail');`);
    files[`${mod}.${ext}`] = `${lines.join('\n')}\n`;
  }
  return files;
}

/** One settled import()/require() as a runtime-neutral token. */
export function outcomeToken(error: unknown, value?: unknown): string {
  if (error === undefined) {
    const v = (value as { v?: unknown } | undefined)?.v;
    return `ok:${String(v)}`;
  }
  const e = error as { message?: unknown; code?: unknown; name?: unknown };
  const message = String(e?.message);
  const missing = message.match(/missing-(\w+)\./);
  if (missing) return `missing:${missing[1]}`;
  const thrown = message.match(/^(\w+)-fail$/);
  if (thrown) return `throw:${thrown[1]}`;
  const nodeSyntax = message.match(/Unexpected identifier '(\w)\1'/);
  if (nodeSyntax) return `syntax:${nodeSyntax[1]}`;
  const riftySyntax = message.match(/Failed to parse ESM source for \/work\/(\w+)\./);
  if (riftySyntax) return `syntax:${riftySyntax[1]}`;
  if (typeof e?.code === 'string' && e.code.startsWith('ERR_REQUIRE')) return e.code;
  return `other:${String(e?.code ?? e?.name)}:${message.slice(0, 80)}`;
}

export const OP_TIMEOUT_MS = 1500;
export const POOL = 32;

/** Runs `run` over `cells` with at most `POOL` in flight. */
export async function pooled<T>(
  cells: readonly Cell[],
  run: (cell: Cell) => Promise<T>,
): Promise<T[]> {
  const out: T[] = new Array(cells.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: POOL }, async () => {
      for (;;) {
        const i = next++;
        if (i >= cells.length) return;
        out[i] = await run(cells[i] as Cell);
      }
    }),
  );
  return out;
}

const NODE_HOOKS = `
let delays = {};
export function initialize(data) { delays = data; }
export async function load(url, context, next) {
  const m = url.match(/\\/c(\\d+)\\/(\\w+)\\.mjs$/);
  const d = m && delays[m[1]]?.[m[2]];
  if (d) await new Promise((resolve) => setTimeout(resolve, d));
  return next(url, context);
}
`;

const NODE_DRIVER = `
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { pathToFileURL } from 'node:url';
const [base, withHooks] = [process.argv[2], process.argv[3] === '1'];
const cells = JSON.parse(readFileSync(base + '/cells.json', 'utf8'));
if (withHooks) {
  const delays = Object.fromEntries(cells.map((c) => [c.id, c.delays]));
  register(pathToFileURL(base + '/hooks.mjs'), { data: delays });
}
const { outcomeToken } = await import(pathToFileURL(base + '/token.mjs'));
const timeout = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('HANG'), ${OP_TIMEOUT_MS}))]);
const settle = (p) => timeout(p.then((v) => outcomeToken(undefined, v), (e) => outcomeToken(e)));
async function run(cell) {
  const dir = base + '/c' + cell.id;
  const require = createRequire(dir + '/main.cjs');
  const out = [];
  for (const op of cell.ops) {
    if (op.kind === 'require') {
      let token;
      try { token = outcomeToken(undefined, require('./' + op.mod + '.mjs')); } catch (e) { token = outcomeToken(e); }
      out.push(op.mod + '=' + token);
    } else {
      const tokens = await Promise.all(op.mods.map((m) => settle(import(pathToFileURL(dir + '/' + m + '.mjs').href))));
      op.mods.forEach((m, i) => out.push(m + '=' + tokens[i]));
    }
  }
  return out.join(' ');
}
const results = {};
let next = 0;
await Promise.all(Array.from({ length: ${POOL} }, async () => {
  for (;;) { const i = next++; if (i >= cells.length) return; results[cells[i].id] = await run(cells[i]); }
}));
process.stdout.write(JSON.stringify(results));
process.exit(0);
`;

const NODE_ABORTED = '\0aborted';

/** A cell's identity across runs: its ids restart with every `--shape`. */
export function cellSignature(cell: Cell): string {
  return `${cell.shape}|${JSON.stringify(cell.failures)}|${JSON.stringify(cell.delays)}`;
}

/** Real Node, one process per call: `cells` all sync, or all delayed through the load hook. */
export async function runCellsInNode(
  nodeBinary: string,
  cells: readonly Cell[],
  withHooks: boolean,
): Promise<Map<number, string>> {
  const base = await mkdtemp(join(tmpdir(), 'rifty-esm-matrix-'));
  try {
    await writeFile(join(base, 'cells.json'), JSON.stringify(cells));
    await writeFile(join(base, 'hooks.mjs'), NODE_HOOKS);
    await writeFile(join(base, 'driver.mjs'), NODE_DRIVER);
    await writeFile(join(base, 'token.mjs'), `export ${outcomeToken.toString()}\n`);
    await writeFile(join(base, 'package.json'), '{"type":"module"}');
    for (const cell of cells) {
      const dir = join(base, `c${cell.id}`);
      await mkdir(dir);
      for (const [name, source] of Object.entries(cellSources(cell, 'mjs'))) {
        await writeFile(join(dir, name), source);
      }
    }
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(nodeBinary, [join(base, 'driver.mjs'), base, withHooks ? '1' : '0']);
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString();
      });
      child.stderr.on('data', (chunk: Buffer) => {
        err += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(out);
        // V8's own abort (`# Fatal error … Check failed`): Node failing, not this harness.
        else if (err.includes('# Fatal error')) resolve(NODE_ABORTED);
        else reject(new Error(`node ${code}: ${err}`));
      });
    });
    if (stdout === NODE_ABORTED) return new Map(cells.map((cell) => [cell.id, 'NODE-CRASH']));
    const parsed = JSON.parse(stdout) as Record<string, string>;
    return new Map(Object.entries(parsed).map(([id, answer]) => [Number(id), answer]));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
