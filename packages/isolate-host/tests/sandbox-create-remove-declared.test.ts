/**
 * Declared: host `writeFile`/`remove` cells where the sandbox's create and remove rules answer
 * otherwise than Node, the same on main (backlog vfs/one-path-walk-for-consumers: `create(asked)` /
 * `removeAll(asked)` on the view). Oracle as `sandbox-links-paths`: real Node on a real directory
 * read as `/workspace` (`writeFile` = `mkdirSync(dirname, {recursive})` + `writeFileSync`, `remove`
 * = `rmSync(p, {recursive})`). Pinned both ways: Node's answers as measured, the sandbox's as they
 * are — either changing reds the row.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.ts';

interface Sandbox {
  writeFile(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  list(path?: string): Promise<readonly { name: string }[]>;
  exec(path: string): Promise<{ exitCode: number | null }>;
  destroy(): Promise<void>;
}
const createSandbox = (): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: () => Promise<Sandbox> }).createSandbox();

const MAKE = `const fs = require('fs');
fs.mkdirSync('deep/sub', { recursive: true }); fs.writeFileSync('deep/f', 'deep');
fs.writeFileSync('deep/sub/s', 'sub'); fs.writeFileSync('file', 'F');
fs.symlinkSync('deep/sub', 'L'); fs.symlinkSync('file/', 'fs'); fs.symlinkSync('ghost/', 'ds');
fs.symlinkSync('/', 'root');`;

/** A link body naming a directory, and the root, asked for a file: `open(O_CREAT)` is `EISDIR`. */
const WRITES = ['fs', 'ds', 'root', '/', '/.', '/..'];
/** A final `..`: Node's `remove_all` empties the directory it names, which stays; the sandbox removes it. */
const REMOVES = ['L/..', 'deep/sub/..'];

const code = (error: unknown): string => String((error as { code?: unknown }).code);
async function outcome(run: () => unknown): Promise<string> {
  try {
    await run();
    return 'ok';
  } catch (error) {
    return code(error);
  }
}
const nodePath = (dir: string, p: string): string => (p.startsWith('/') ? p : `${dir}/${p}`);

describe('declared: sandbox writeFile/remove where its create and remove rules are not Node’s', () => {
  it('writeFile: a link body naming a directory, the root', async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'isolate-host-declared-'));
    const node: string[] = [];
    const sandbox: string[] = [];
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      for (const p of WRITES)
        node.push(
          `${p} ${await outcome(() => {
            const q = nodePath(dir, p);
            fs.mkdirSync(dirname(q), { recursive: true });
            fs.writeFileSync(q, 'X');
          })}`,
        );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const sb = await createSandbox();
    try {
      await sb.writeFile('make.cjs', MAKE);
      expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      for (const p of WRITES) sandbox.push(`${p} ${await outcome(() => sb.writeFile(p, 'X'))}`);
    } finally {
      await sb.destroy();
    }
    expect(node).toEqual([
      'fs EISDIR',
      'ds EISDIR',
      'root EISDIR',
      '/ EISDIR',
      '/. EISDIR',
      '/.. EISDIR',
    ]);
    expect(sandbox).toEqual([
      'fs ENOTDIR',
      'ds ENOENT',
      'root EINVAL',
      '/ EINVAL',
      '/. EINVAL',
      '/.. EINVAL',
    ]);
  }, 60_000);

  it('remove of a final `..`: what is left of `deep`', async () => {
    const left = { node: [] as string[], sandbox: [] as string[] };
    for (const p of REMOVES) {
      const dir = fs.mkdtempSync(join(tmpdir(), 'isolate-host-declared-'));
      try {
        fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
        execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
        const r = await outcome(() => fs.rmSync(nodePath(dir, p), { recursive: true }));
        left.node.push(
          `${p} ${r} ${fs.existsSync(`${dir}/deep`) ? fs.readdirSync(`${dir}/deep`).sort().join(',') || '(empty)' : 'GONE'}`,
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      const sb = await createSandbox();
      try {
        await sb.writeFile('make.cjs', MAKE);
        expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
        const r = await outcome(() => sb.remove(p));
        const deep = await outcome(() => sb.list('deep'));
        left.sandbox.push(
          `${p} ${r} ${
            deep === 'ok'
              ? (await sb.list('deep'))
                  .map((e) => e.name)
                  .sort()
                  .join(',') || '(empty)'
              : 'GONE'
          }`,
        );
      } finally {
        await sb.destroy();
      }
    }
    expect(left).toEqual({
      node: ['L/.. ok (empty)', 'deep/sub/.. ok (empty)'],
      sandbox: ['L/.. ok GONE', 'deep/sub/.. ok GONE'],
    });
  }, 60_000);
});
