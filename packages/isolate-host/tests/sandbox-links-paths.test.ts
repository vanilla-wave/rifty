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
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GUEST_DIRS, MemoryFsSync, snapshotBudget, snapshotFs } from '../src/codec.ts';
import * as pkg from '../src/index.ts';
import { type OracleJail, createOracleJail } from './oracle-jail.ts';
import { smallArtifact } from './small-template.ts';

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
  readonly node: (jail: OracleJail, path: string) => unknown;
  readonly sandbox: (sb: Sandbox, path: string) => Promise<unknown>;
}

function ops(): Op[] {
  const list: Op[] = [];
  for (const link of LINKS)
    for (const shape of SHAPES) {
      list.push({
        name: `readFile ${at(shape, link, 'f')}`,
        node: (_jail, p) => fs.readFileSync(p, 'utf8'),
        sandbox: async (sb, p) => Buffer.from(await sb.readFile(p)).toString(),
      });
      list.push({
        name: `list ${at(shape, link, '')}`,
        node: (_jail, p) => fs.readdirSync(p).sort(),
        sandbox: async (sb, p) => (await sb.list(p)).map((e) => e.name),
      });
      for (const name of [`w-${link}-${list.length}`, `nd-${link}-${list.length}/x`])
        list.push({
          name: `writeFile ${at(shape, link, name)}`,
          node: (jail, p) => jail.write(p, name),
          sandbox: (sb, p) => sb.writeFile(p, name),
        });
    }
  for (const link of FINAL_LINKS)
    for (const shape of FINAL) {
      const p = at(shape, link, '');
      list.push({
        name: `readFile ${p}`,
        node: (_jail, q) => fs.readFileSync(q, 'utf8'),
        sandbox: async (sb, q) => Buffer.from(await sb.readFile(q)).toString(),
      });
      list.push({
        name: `list ${p}`,
        node: (_jail, q) => fs.readdirSync(q).sort(),
        sandbox: async (sb, q) => (await sb.list(q)).map((e) => e.name),
      });
      list.push({
        name: `writeFile ${p}`,
        node: (jail, q) => jail.write(q, 'w'),
        sandbox: (sb, q) => sb.writeFile(q, 'w'),
      });
    }
  removes.forEach(({ link, shape }, i) =>
    list.push({
      name: `remove ${at(shape, link, `v${i}`)}`,
      node: (jail, p) => jail.remove(p),
      sandbox: (sb, p) => sb.remove(p),
    }),
  );
  for (const link of FINAL_LINKS)
    for (const shape of FINAL)
      list.push({
        name: `remove ${at(shape, link, '')}`,
        node: (jail, p) => jail.remove(p),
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

// Linux Node v24.16.0, fresh directory per write. Node keeps `new/../` in the mkdir error's
// path. The sandbox reports the lexical sandbox name while walking the original components.
describe('sandbox writeFile creates parents as it walks', () => {
  const links = { alias: 'new', dangling: 'absent' };
  const template = smallArtifact({ file: 'F' }, 'write-parents', { links });
  const seed = new MemoryFsSync();
  for (const d of GUEST_DIRS) seed.mkdirSync(d, { recursive: true });
  const empty = snapshotBudget(seed);
  seed.writeFileSync('/workspace/file', Buffer.from('F'));
  for (const [link, target] of Object.entries(links))
    seed.symlinkSync(target, `/workspace/${link}`);
  for (const path of ['/', W, '/workspace/file'])
    seed.restoreStatSync(path, { atimeMs: 1, mtimeMs: 2, ctimeMs: 3, birthtimeMs: 4 });
  const full = snapshotBudget(seed);
  const snapshot = snapshotFs(seed, { template: null, maxBytes: full });

  for (const [dir, options, maxFsBytes] of [
    [W, { snapshot }, full],
    ['/node_modules', { template }, empty],
  ] as const) {
    const initial = [`${dir}/alias -> new`, `${dir}/dangling -> absent`, `${dir}/file = F`];
    for (const prefix of ['', 'new/../']) {
      for (const [parent, code] of [
        ['file', 'EEXIST'],
        ['file/a', 'ENOTDIR'],
        ['dangling', 'ENOENT'],
        ['dangling/a', 'ENOENT'],
        ['alias', null],
        ['new', null],
      ] as const) {
        if (!prefix && !code) continue;
        const path = `${dir}/${prefix}${parent}/x`;
        it(path, async () => {
          const sb = await pkg.createSandbox(options);
          try {
            const write = sb.writeFile(path, 'W');
            if (code)
              await expect(write).rejects.toMatchObject({
                code,
                syscall: 'mkdir',
                path: `${dir}/${parent}`,
              });
            else await write;
            const tree = [...initial];
            if (prefix) tree.push(`${dir}/new/`);
            if (!code) tree.push(`${dir}/new/x = W`);
            expect(await dumpSandbox(sb, dir)).toEqual(tree);
          } finally {
            await sb.destroy();
          }
        });
      }
    }
    for (const tail of ['alias/x', 'file/x', 'file']) {
      it(`maxFsBytes restores ${dir} after creating parents before ${tail}`, async () => {
        const sb = await pkg.createSandbox({ ...options, maxFsBytes });
        try {
          await expect(sb.writeFile(`${dir}/new/sub/../../${tail}`, 'W')).rejects.toMatchObject({
            code: 'ERR_ISOLATE_HOST_SANDBOX_FULL',
          });
          if (dir === W) expect(await sb.snapshot()).toEqual(snapshot);
          expect(await dumpSandbox(sb, dir)).toEqual(initial);
        } finally {
          await sb.destroy();
        }
      });
    }
  }
});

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
    const jail = createOracleJail('isolate-host-link-paths-');
    const dir = jail.workspace;
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      for (const op of table)
        node.set(op.name, await outcome(() => op.node(jail, paths(op.name, dir).node)));
      trees.node = dumpNode(dir);
    } finally {
      jail.cleanup();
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
