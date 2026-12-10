/**
 * ESM graph outcome matrix: graph shapes × failing modules × every completion order of rifty's
 * asynchronous preparations (a `transformSource` delay per module, on a virtual clock), each
 * compared with real Node on the settled value or error of every import()/require() a cell makes.
 * Node answers once per group (shape × failures): its link loads every module synchronously in
 * DFS order (`ModuleJobBase.syncLink`, `assert(!isPromise(job))`,
 * lib/internal/modules/esm/module_job.js v24.16.0), so no completion order exists on its side.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Failure = 'syntax' | 'missing' | 'tla-throw';
export type Op =
  /** The i-th module is imported `i × stagger` ms after the first (0: the same tick). */
  | { readonly kind: 'import'; readonly mods: readonly string[]; readonly stagger?: number }
  | { readonly kind: 'require'; readonly mod: string };

export interface Shape {
  readonly name: string;
  readonly roots: readonly string[];
  readonly edges: Readonly<Record<string, readonly string[]>>;
  /** Non-root modules: the ones that fail and whose preparation is delayed. */
  readonly members: readonly string[];
  /** A require() reaching this module before the roots are imported (no delays: sync). */
  readonly requireFirst?: string;
  /** A module imported with the roots, `afterMs` after them (while their graph prepares). */
  readonly alongside?: { readonly mod: string; readonly afterMs: number };
  /** A module whose body awaits `SLOW_MS` before its exports: a read before then is `early`. */
  readonly slow?: string;
  /** Modules that may fail; default `members`. */
  readonly failing?: readonly string[];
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
  readonly slow?: string;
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
  {
    name: 'diamond+root-fails',
    roots: ['R'],
    edges: DIAMOND,
    members: ['a', 'b', 'c', 'd'],
    failing: ['R', 'a', 'b', 'c', 'd'],
  },
  // A member imported while a root's graph prepares it (6 ms: between delay steps) or in the
  // same tick: it settles on its own graph, never on the root's failure past it.
  ...['a', 'b', 'c', 'd'].flatMap((mod) =>
    [0, 6].map((afterMs) => ({
      name: `diamond+${mod}@${afterMs}ms`,
      roots: ['R'],
      edges: DIAMOND,
      members: ['a', 'b', 'c', 'd'],
      alongside: { mod, afterMs },
    })),
  ),
  // A refused require() first, then its module imported again while the import() of the roots
  // evaluates a slow module: the later import() waits for that evaluation, as the first does.
  ...['R', 'a', 'c'].flatMap((mod) =>
    ['R', 'a', 'c', 'd'].map((slow) => ({
      name: `diamond+require-${mod}+slow-${slow}`,
      roots: ['R'],
      edges: DIAMOND,
      members: ['a', 'b', 'c', 'd'],
      requireFirst: mod,
      alongside: { mod, afterMs: 10 },
      slow,
    })),
  ),
];

export const SLOW_MS = 200;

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
    const first: Op = shape.alongside
      ? {
          kind: 'import',
          mods: [...shape.roots, shape.alongside.mod],
          stagger: shape.alongside.afterMs,
        }
      : { kind: 'import', mods: shape.roots };
    const ops: Op[] = [
      ...(shape.requireFirst ? [{ kind: 'require', mod: shape.requireFirst } as const] : []),
      first,
      ...shape.members.map((mod) => ({ kind: 'import', mods: [mod] }) as const),
    ];
    for (const failures of failureAssignments(shape.failing ?? shape.members)) {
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
          ...(shape.slow ? { slow: shape.slow } : {}),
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
    if (mod === cell.slow) lines.push(`await new Promise((r) => setTimeout(r, ${SLOW_MS}));`);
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
    try {
      return `ok:${String((value as { v?: unknown } | undefined)?.v)}`;
    } catch {
      // A namespace whose module has not evaluated yet: its export still in TDZ.
      return 'early';
    }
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
  // No spaces: a cell's answer is its tokens joined by spaces.
  return `other:${String(e?.code ?? e?.name)}:${message.slice(0, 80).replace(/\s+/g, '_')}`;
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

const NODE_DRIVER = `
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const base = process.argv[2];
const cells = JSON.parse(readFileSync(base + '/cells.json', 'utf8'));
const { outcomeToken } = await import(pathToFileURL(base + '/token.mjs'));
const timeout = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('HANG'), ${OP_TIMEOUT_MS}))]);
const settle = (p) => timeout(p.then((v) => outcomeToken(undefined, v), (e) => outcomeToken(e)));
const later = (ms, start) => (ms ? new Promise((r) => setTimeout(r, ms)).then(start) : start());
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
      const tokens = await Promise.all(op.mods.map((m, i) => later(i * (op.stagger ?? 0), () => settle(import(pathToFileURL(dir + '/' + m + '.mjs').href)))));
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

/** Real Node, one process per call. */
export async function runCellsInNode(
  nodeBinary: string,
  cells: readonly Cell[],
): Promise<Map<number, string>> {
  const base = await mkdtemp(join(tmpdir(), 'rifty-esm-matrix-'));
  try {
    await writeFile(join(base, 'cells.json'), JSON.stringify(cells));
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
      const child = spawn(nodeBinary, [join(base, 'driver.mjs'), base]);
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
