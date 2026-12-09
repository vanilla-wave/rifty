/**
 * One 40-link budget per path walk (Linux `MAXSYMLINKS`), generated: host file ops on paths whose
 * links, summed over the walk's components, come to 40 or more. Oracle: real Node on a real
 * directory read as `/workspace`, made by the same program (`sandbox-links-paths.test.ts`'s ops).
 * Cells the sandbox answers otherwise are declared with its outcome (backlog
 * vfs/one-path-walk-for-consumers): pinned both ways, a fix reds its row.
 *
 *   D/  D/E/  pN -> pN_1 -> … -> D (N links)  D/qM -> … -> E (M links)  g, v* in D and E
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.ts';

interface Sandbox {
  writeFile(path: string, data: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  list(path?: string): Promise<readonly { name: string }[]>;
  remove(path: string): Promise<void>;
  exec(path: string): Promise<{ exitCode: number | null; stderr: string }>;
  destroy(): Promise<void>;
}
const createSandbox = (): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: () => Promise<Sandbox> }).createSandbox();

/** Links walked: a `pN` then a `qM` inside `D`; 40 is the last that resolves. */
const PREFIXES = ['p20/q20', 'p20/q21', 'p21/q19', 'p21/q20', 'p21/q21', 'p40', 'p41'] as const;
const MAKE = `const fs = require('fs');
const chain = (dir, name, n, to) => {
  for (let i = 0; i < n; i++) fs.symlinkSync(i === n - 1 ? to : name + '_' + (i + 1), dir + (i ? name + '_' + i : name));
};
fs.mkdirSync('D/E', { recursive: true });
for (const d of ['D/', 'D/E/']) {
  fs.writeFileSync(d + 'g', d);
  for (let i = 0; i < ${PREFIXES.length}; i++) fs.writeFileSync(d + 'v' + i, d);
}
for (const n of [20, 21, 40, 41]) chain('', 'p' + n, n, 'D');
for (const m of [19, 20, 21]) chain('D/', 'q' + m, m, 'E');`;

type Outcome = { value: unknown } | { code: string };
interface Op {
  readonly name: string;
  readonly node: (path: string) => unknown;
  readonly sandbox: (sb: Sandbox, path: string) => Promise<unknown>;
}

const write = (p: string) => ({
  node: (q: string) => {
    fs.mkdirSync(dirname(q), { recursive: true });
    fs.writeFileSync(q, p);
  },
  sandbox: (sb: Sandbox, q: string) => sb.writeFile(q, p),
});
/** Reads first, then writes, then removes: no op sees another's effect. */
const ops: Op[] = [
  ...PREFIXES.flatMap((p) => [
    {
      name: `readFile ${p}/g`,
      node: (q: string) => fs.readFileSync(q, 'utf8'),
      sandbox: async (sb: Sandbox, q: string) => Buffer.from(await sb.readFile(q)).toString(),
    },
    {
      name: `list ${p}`,
      node: (q: string) => fs.readdirSync(q).sort(),
      sandbox: async (sb: Sandbox, q: string) => (await sb.list(q)).map((e) => e.name).sort(),
    },
  ]),
  ...PREFIXES.flatMap((p, i) => [
    { name: `writeFile ${p}/w`, ...write(p) },
    { name: `writeFile ${p}/nd${i}/w`, ...write(p) },
  ]),
  ...PREFIXES.map((p, i) => ({
    name: `remove ${p}/v${i}`,
    node: (q: string) => fs.rmSync(q, { recursive: true }),
    sandbox: (sb: Sandbox, q: string) => sb.remove(q),
  })),
];

/** The sandbox's outcome where it is not Node's (declared). */
/** `writeFile`'s landing walk budgets each component apart: 41/42 links land (Node: ELOOP). */
const written: Outcome = { value: null };
const DECLARED: Readonly<Record<string, Outcome>> = {
  'writeFile p20/q21/w': written,
  'writeFile p20/q21/nd1/w': written,
  'writeFile p21/q20/w': written,
  'writeFile p21/q20/nd3/w': written,
  'writeFile p21/q21/w': written,
  'writeFile p21/q21/nd4/w': written,
};

async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    const value = await run();
    return { value: value === undefined ? null : value };
  } catch (error) {
    return { code: String((error as { code?: unknown }).code) };
  }
}

describe('a path walk takes 40 links in all, across its components', () => {
  const node = new Map<string, Outcome>();
  const sandbox = new Map<string, Outcome>();

  it('runs every op on both sides', async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'isolate-host-link-hops-'));
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      for (const op of ops)
        node.set(op.name, await outcome(() => op.node(`${dir}/${op.name.split(' ')[1]}`)));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const sb = await createSandbox();
    try {
      await sb.writeFile('make.cjs', MAKE);
      expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      for (const op of ops)
        sandbox.set(op.name, await outcome(() => op.sandbox(sb, op.name.split(' ')[1] as string)));
    } finally {
      await sb.destroy();
    }
  }, 60_000);

  for (const op of ops)
    it(op.name, () => {
      const pin = DECLARED[op.name];
      if (pin === undefined) expect(sandbox.get(op.name)).toEqual(node.get(op.name));
      else {
        expect(sandbox.get(op.name)).toEqual(pin);
        expect(node.get(op.name)).not.toEqual(pin);
      }
    });
});
