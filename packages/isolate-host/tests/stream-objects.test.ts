/**
 * What a guest can hand Node's stream core that is a stream in Node and none of the core's here
 * (unit 8c-i; `fault-classes.md` §Class-kill): the inventory is live Node's, so a builtin export or a
 * ceiling that becomes a real object is red here until someone classifies it.
 * - `stream-objects.json`: each entry's class in the guest — the core's, a loud ceiling, absent, or
 *   `other`: rifty's own object, which is in `OTHERS` and gets the operation table.
 * - `stream-object-ops.json`: each operation over each of them that is not Node's outcome, beside
 *   Node's; owners below. `does not settle` is silent, only where Node's is; `throws uncaught,
 *   unsettled` is loud: the throw ends the process unless the program handles `uncaughtException`.
 *
 * Limit of the inventory: exports and `process`'s members are Node's own answer; an object only a call
 * gives is in `HANDED` (17 calls, `fixtures/stream-core/stream-objects.cjs`), a list kept by hand. To add
 * one: its call there, its class in `stream-objects.json`; if it is `other`, an `OTHERS` entry, an
 * `OBJECTS` line in `stream-object-ops.cjs` and its cells.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import opsPins from './stream-object-ops.json' with { type: 'json' };
import classes from './stream-objects.json' with { type: 'json' };
import { ended, stdoutJson } from './support.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/stream-core');
const read = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');
const OBJECTS = read('stream-objects.cjs');
const OPS = read('stream-object-ops.cjs');

/** rifty's objects, as the operation table names them, and the owner of what is not Node's. */
const OTHERS: Readonly<
  Record<string, { readonly entries: readonly string[]; readonly owner: string }>
> = {
  'process.stdin': {
    entries: ['process stdin', 'readline.createInterface({ input }).input'],
    owner: 'runtime-js/process-stdio-writable-end-surface (stdin, its pull-API gap)',
  },
  'crypto.Hash': {
    entries: ['crypto Hash', "crypto.createHash('sha256')"],
    owner: 'runtime-js/crypto-hash-not-transform',
  },
  'crypto.Hmac': {
    entries: ['crypto Hmac', "crypto.createHmac('sha256', 'k')"],
    owner: 'runtime-js/crypto-hash-not-transform',
  },
};

/**
 * Core streams the guest builds where Node's own code builds them (`isolate-guest/src/guest/stdio-streams.ts`):
 * `core` in the inventory, still in the operation table, and the owner of what is not Node's.
 */
const BUILT: Readonly<Record<string, { readonly owner: string }>> = {
  'process.stdout': {
    owner: 'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)',
  },
  'process.stderr': {
    owner: 'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)',
  },
};

/** `node main.cjs <args>` in a directory of its own, an empty stdin. */
function inNode(text: string, args: readonly string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'stream-objects-'));
  writeFileSync(join(dir, 'main.cjs'), text);
  return new Promise((done) => {
    const child = spawn(process.execPath, ['main.cjs', ...args], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin' },
      stdio: 'pipe',
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.resume();
    child.stdin.end();
    child.on('close', () => {
      rmSync(dir, { recursive: true, force: true });
      done(out);
    });
  });
}
async function inIsolate(text: string, args: readonly string[]) {
  const sb = await createSandbox();
  try {
    await sb.writeFile('main.cjs', text);
    return await sb.exec('main.cjs', { args: [...args], timeoutMs: 20_000 });
  } finally {
    await sb.destroy();
  }
}

/** Several at once only where that starves no other file of the job. */
const test = availableParallelism() >= 16 ? it.concurrent : it;

describe('Node’s streams in the guest', () => {
  it('every stream Node exports or hands out is classified', { timeout: 60_000 }, async () => {
    const entries = (await inNode(OBJECTS, ['list'])).trim().split('\n');
    expect(entries.length).toBeGreaterThan(50);
    const r = await inIsolate(OBJECTS, ['classify', ...entries]);
    expect(r.stderr).toBe('');
    const here = stdoutJson<Record<string, string>>(r);
    expect(here, ended(r)).toEqual(classes);
    const others = Object.keys(here).filter((k) => here[k]?.startsWith('other '));
    expect(
      Object.values(OTHERS)
        .flatMap((o) => o.entries)
        .sort(),
    ).toEqual(others.sort());
  });
});

describe('Node’s stream functions over the guest’s own objects', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stream-ops-'));
  const [ops, names] = JSON.parse(
    spawnSync(process.execPath, [join(FIXTURES, 'stream-object-ops.cjs'), 'list'], {
      cwd: dir,
      encoding: 'utf8',
    }).stdout,
  ) as [string[], string[]];
  rmSync(dir, { recursive: true, force: true });
  it('has every object', () =>
    expect([...names].sort()).toEqual([...Object.keys(OTHERS), ...Object.keys(BUILT)].sort()));
  const pins = opsPins as Readonly<
    Record<string, { readonly node: string; readonly here: string }>
  >;
  it('each pin names a cell', () => {
    const cells = new Set(names.flatMap((name) => ops.map((op) => `${op} ${name}`)));
    expect(Object.keys(pins).filter((k) => !cells.has(k))).toEqual([]);
  });
  for (const name of names)
    for (const op of ops) {
      const cell = `${op} ${name}`;
      const pin = pins[cell];
      test(
        pin === undefined ? cell : `${cell} — pinned: ${(OTHERS[name] ?? BUILT[name])?.owner}`,
        { timeout: 60_000 },
        async () => {
          const outcome = (out: string): string =>
            out
              .split('\n')
              .flatMap((l) => (l.includes(`${cell} => `) ? [l.slice(l.indexOf(' => ') + 4)] : []))
              .join(' ; ');
          const node = outcome(await inNode(OPS, [op, name]));
          const r = await inIsolate(OPS, [op, name]);
          const here = `${outcome(r.stdout)}${r.exitCode === 0 ? '' : ` exit ${r.exitCode}`}`;
          expect({ node, here }).toEqual(pin ?? { node, here: node });
          if (pin === undefined) return;
          expect(here, 'a pin is not Node’s value').not.toBe(node);
          if (!node.startsWith('does not settle'))
            expect(here, 'a silent hang Node does not have').not.toMatch(/^does not settle/);
        },
      );
    }
});
