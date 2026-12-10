/**
 * Host file ops over paths that cross a link (ADR-0596), generated: link kinds × path shapes ×
 * ops. The oracle is real Node on a real directory read as `/workspace`, the same tree made by the
 * same program: `readFile` = `fs.readFileSync`, `list` = `fs.readdirSync`, `remove` =
 * `fs.rmSync(p, {recursive: true})`, `writeFile` = `fs.mkdirSync(path.dirname(p), {recursive:
 * true})` then `fs.writeFileSync` — each on the sandbox path as given (`..` after a link is the
 * kernel's: physical). Ops run in one order on both sides; each op's outcome and the tree after
 * all of them are compared.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.ts';

interface Entry {
  readonly name: string;
  readonly type: 'file' | 'directory' | 'symlink';
  readonly target?: string;
}
interface Sandbox {
  writeFile(path: string, data: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  list(path?: string): Promise<readonly Entry[]>;
  remove(path: string): Promise<void>;
  exec(path: string): Promise<{ exitCode: number | null; stderr: string }>;
  destroy(): Promise<void>;
}
const createSandbox = (): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: () => Promise<Sandbox> }).createSandbox();

const W = '/workspace';
const LINKS = ['dir', 'chain', 'abs', 'dangling', 'loop', 'tofile', 'nothere', 'f'] as const;
/** `L` the link (or a missing name / a file), `N` the name after it. */
const SHAPES = ['L/../N', `${W}/L/../N`, './L/./../N'] as const;
const at = (shape: string, link: string, name: string) =>
  shape.replace('L', link).replace('N', name);
/** A path ending in the entry itself, a trailing `/` or `.` asking for a directory; `real` one. */
const FINAL = ['L/.', `${W}/L/./`, 'L/'] as const;
const FINAL_LINKS = [...LINKS, 'real'] as const;

/** One victim per remove case, in the workspace and under `deep` (where `L/..` may lead). */
const removes = LINKS.flatMap((link) => SHAPES.map((shape) => ({ link, shape })));
const MAKE = `const fs = require('fs');
fs.mkdirSync('deep/sub', { recursive: true }); fs.mkdirSync('real/in', { recursive: true });
fs.writeFileSync('f', 'top'); fs.writeFileSync('deep/f', 'deep');
fs.writeFileSync('deep/sub/s', 'sub'); fs.writeFileSync('real/in/r', 'real');
for (let i = 0; i < ${removes.length}; i++) {
  fs.writeFileSync('v' + i, 'top'); fs.writeFileSync('deep/v' + i, 'deep');
}
fs.symlinkSync('deep/sub', 'dir'); fs.symlinkSync('dir', 'chain');
fs.symlinkSync(process.cwd() + '/deep/sub', 'abs'); fs.symlinkSync('nope', 'dangling');
fs.symlinkSync('loop', 'loop'); fs.symlinkSync('f', 'tofile');`;

type Outcome = { value: unknown } | { code: string };
interface Op {
  readonly name: string;
  readonly node: (path: string) => unknown;
  readonly sandbox: (sb: Sandbox, path: string) => Promise<unknown>;
}

function ops(): Op[] {
  const list: Op[] = [];
  for (const link of LINKS)
    for (const shape of SHAPES) {
      list.push({
        name: `readFile ${at(shape, link, 'f')}`,
        node: (p) => fs.readFileSync(p, 'utf8'),
        sandbox: async (sb, p) => Buffer.from(await sb.readFile(p)).toString(),
      });
      list.push({
        name: `list ${at(shape, link, '')}`,
        node: (p) => fs.readdirSync(p).sort(),
        sandbox: async (sb, p) => (await sb.list(p)).map((e) => e.name),
      });
      for (const name of [`w-${link}-${list.length}`, `nd-${link}-${list.length}/x`])
        list.push({
          name: `writeFile ${at(shape, link, name)}`,
          node: (p) => {
            fs.mkdirSync(dirname(p), { recursive: true });
            fs.writeFileSync(p, name);
          },
          sandbox: (sb, p) => sb.writeFile(p, name),
        });
    }
  for (const link of FINAL_LINKS)
    for (const shape of FINAL) {
      const p = at(shape, link, '');
      list.push({
        name: `readFile ${p}`,
        node: (q) => fs.readFileSync(q, 'utf8'),
        sandbox: async (sb, q) => Buffer.from(await sb.readFile(q)).toString(),
      });
      list.push({
        name: `list ${p}`,
        node: (q) => fs.readdirSync(q).sort(),
        sandbox: async (sb, q) => (await sb.list(q)).map((e) => e.name),
      });
      list.push({
        name: `writeFile ${p}`,
        node: (q) => {
          fs.mkdirSync(dirname(q), { recursive: true });
          fs.writeFileSync(q, 'w');
        },
        sandbox: (sb, q) => sb.writeFile(q, 'w'),
      });
    }
  removes.forEach(({ link, shape }, i) =>
    list.push({
      name: `remove ${at(shape, link, `v${i}`)}`,
      node: (p) => fs.rmSync(p, { recursive: true }),
      sandbox: (sb, p) => sb.remove(p),
    }),
  );
  for (const link of FINAL_LINKS)
    for (const shape of FINAL)
      list.push({
        name: `remove ${at(shape, link, '')}`,
        node: (p) => fs.rmSync(p, { recursive: true }),
        sandbox: (sb, p) => sb.remove(p),
      });
  return list;
}

/** The op's path on each side: a `/workspace` path is the real directory's there. */
function paths(name: string, dir: string): { node: string; sandbox: string } {
  const p = name.slice(name.indexOf(' ') + 1);
  const rel = p.startsWith(`${W}/`) ? p.slice(W.length + 1) : p;
  return { node: `${dir}/${rel}`, sandbox: p };
}

async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    const value = await run();
    return { value: value === undefined ? null : value };
  } catch (error) {
    return { code: String((error as { code?: unknown }).code) };
  }
}

/** Every entry under the workspace as `path: kind[content|target]`, links not followed. */
async function dumpSandbox(sb: Sandbox, dir = W, out: string[] = []): Promise<string[]> {
  for (const e of await sb.list(dir)) {
    const path = `${dir}/${e.name}`;
    if (e.type === 'symlink') out.push(`${path} -> ${e.target}`);
    else if (e.type === 'directory') {
      out.push(`${path}/`);
      await dumpSandbox(sb, path, out);
    } else if (!e.name.endsWith('.cjs'))
      out.push(`${path} = ${Buffer.from(await sb.readFile(path)).toString()}`);
  }
  return out;
}
function dumpNode(root: string, dir = root, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir).sort((a, b) => (a < b ? -1 : 1))) {
    const real = `${dir}/${name}`;
    const path = `${W}${real.slice(root.length)}`;
    const stat = fs.lstatSync(real);
    if (stat.isSymbolicLink()) out.push(`${path} -> ${fs.readlinkSync(real).replace(root, W)}`);
    else if (stat.isDirectory()) {
      out.push(`${path}/`);
      dumpNode(root, real, out);
    } else if (!name.endsWith('.cjs')) out.push(`${path} = ${fs.readFileSync(real, 'utf8')}`);
  }
  return out;
}

describe('host file ops take a path across a link as Node does', () => {
  const table = ops();
  const node = new Map<string, Outcome>();
  const sandbox = new Map<string, Outcome>();
  const trees: { node?: string[]; sandbox?: string[] } = {};

  it('runs every op on both sides', async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'isolate-host-link-paths-'));
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      for (const op of table)
        node.set(op.name, await outcome(() => op.node(paths(op.name, dir).node)));
      trees.node = dumpNode(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const sb = await createSandbox();
    try {
      await sb.writeFile('make.cjs', MAKE);
      expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      for (const op of table)
        sandbox.set(op.name, await outcome(() => op.sandbox(sb, paths(op.name, dir).sandbox)));
      trees.sandbox = await dumpSandbox(sb);
    } finally {
      await sb.destroy();
    }
  }, 60_000);

  for (const op of table)
    it(op.name, () => {
      expect(sandbox.get(op.name)).toEqual(node.get(op.name));
    });

  it('leaves the same tree', () => {
    expect(trees.sandbox).toEqual(trees.node);
  });
});
