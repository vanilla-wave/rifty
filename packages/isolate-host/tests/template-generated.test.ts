/**
 * A sandbox over a template against one without it holding the same files (the oracle: what a
 * template sandbox was before the layer, ADR-0568 Corrections 2026-11-25 — its cap is
 * `maxFsBytes` + the files' budget − an empty sandbox's). Seeded sequences through the public API:
 * host ops and runs interleaved, `/` among the paths, sandboxes at and over the cap, operations
 * refused or failing before others, runs killed (by their memory limit: a deadline's kill lands before
 * or after the guest's writes as the machine pleases — its own row, killed once they ran). Equal: every
 * result and error, the tree at the end.
 */
import { restoreFs, snapshotBudget, snapshotFs } from '@riftydev/isolate-guest';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCodec } from '../src/codec-loader.ts';
import { type Sandbox, createSandbox, registerTemplate } from '../src/index.ts';
import { registeredTemplate } from '../src/template.ts';
import { smallArtifact } from './small-template.ts';
import { childPids, rssKb } from './support.ts';

const FILES: Record<string, string> = {
  'a/index.js': "module.exports = 'a';",
  'a/lib/x.js': 'x',
  'b/index.js': 'b',
};
// A directory whose listing weighs more than a small sandbox has left.
for (let i = 0; i < 120; i++) FILES[`big/f${String(i).padStart(3, '0')}.js`] = '';
const MAX = 60_000;
const SEEDS = 150;
const enc = new TextEncoder();
const EPOCH = { mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0 };

const emptyBudget = (): number => {
  const empty = new MemoryFsSync();
  for (const d of ['/tmp', '/workspace']) empty.mkdirSync(d, { recursive: true });
  return snapshotBudget(empty);
};
/** The oracle's start: the same tree as a sandbox's own files, and its cap. */
function plainStart(): { bytes: Uint8Array; cap: number } {
  const fs = new MemoryFsSync();
  for (const d of ['/node_modules', '/tmp', '/workspace']) fs.mkdirSync(d, { recursive: true });
  for (const [p, text] of Object.entries(FILES)) {
    fs.mkdirSync(`/node_modules/${p.slice(0, p.lastIndexOf('/'))}`, { recursive: true });
    fs.writeFileSync(`/node_modules/${p}`, enc.encode(text));
  }
  const walk = (dir: string): void => {
    for (const d of fs.readdirSync(dir)) {
      const p = `${dir}/${d.name}`;
      if (d.isDirectory) walk(p);
      fs.restoreStatSync(p, EPOCH);
    }
  };
  walk('/node_modules');
  fs.restoreStatSync('/node_modules', EPOCH);
  const cap = MAX + snapshotBudget(fs) - emptyBudget();
  const bytes = snapshotFs(fs, { template: null, maxBytes: cap });
  restoreFs(new MemoryFsSync(), bytes, { template: null, maxBytes: cap });
  return { bytes, cap };
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Op = readonly [string, string, unknown?];
const POOL = [
  '/',
  '/node_modules',
  '/node_modules/a',
  '/node_modules/a/index.js',
  '/node_modules/a/lib',
  '/node_modules/big',
  '/node_modules/big/f007.js',
  '/node_modules/big/new.js',
  '/node_modules/c/new.js',
  '/workspace',
  '/workspace/w',
  '/workspace/w/f.js',
  '/workspace/g.js',
];
const SIZES = [10, 3_000, 20_000, 40_000, 55_000];
function sequence(seed: number): Op[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const ops: Op[] = [];
  for (let i = 0; i < 8; i++) {
    const k = pick([
      'write',
      'write',
      'write',
      'remove',
      'remove',
      'list',
      'read',
      'run',
      'run',
      'kill',
    ]);
    if (k === 'write') ops.push([k, pick(POOL), pick(SIZES)]);
    else if (k === 'run' || k === 'kill') {
      const inner: Op[] = [];
      for (let j = 0; j < 3; j++) {
        const g = pick(['write', 'rm', 'rename', 'mkdir', 'list', 'stat', 'cp']);
        inner.push([g, pick(POOL), g === 'write' ? pick(SIZES) : pick(POOL)]);
      }
      ops.push([k, '', inner]);
    } else ops.push([k, pick(POOL)]);
  }
  ops.push(['run', '', []]);
  return ops;
}
const program = (inner: readonly Op[], killed: boolean): string => `
const fs = require('fs');
for (const [k, p, a] of ${JSON.stringify(inner)}) {
  try {
    let v = 'ok';
    if (k === 'write') fs.writeFileSync(p, 'x'.repeat(a));
    else if (k === 'rm') fs.rmSync(p, { recursive: true });
    else if (k === 'rename') fs.renameSync(p, a);
    else if (k === 'mkdir') fs.mkdirSync(p, { recursive: true });
    else if (k === 'cp') fs.cpSync(p, a, { recursive: true });
    else if (k === 'stat') {
      const s = fs.statSync(p);
      v = [s.isDirectory(), s.size, s.nlink, s.mtimeMs === 0, s.ctimeMs === 0].join();
    } else v = fs.readdirSync(p).map((n) => n + (fs.statSync(p + '/' + n).mtimeMs === 0)).join();
    console.log(v);
  } catch (e) {
    console.log(e.code, e.message);
  }
}
${killed ? 'const keep = []; for (;;) keep.push(new Array(1e6).fill(1.5));' : ''}`;

/** Every op's outcome: a value, or the error's code and message. */
async function apply(sb: Sandbox, [k, p, a]: Op): Promise<string> {
  try {
    if (k === 'write') await sb.writeFile(p, new Uint8Array(a as number).fill(1));
    else if (k === 'remove') await sb.remove(p);
    else if (k === 'list') return JSON.stringify(await sb.list(p));
    else if (k === 'read') return Buffer.from(await sb.readFile(p)).toString('latin1');
    else {
      await sb.writeFile('/tmp/p.cjs', program(a as Op[], k === 'kill'));
      const r = await sb.exec('/tmp/p.cjs', { memoryLimitMb: 64, timeoutMs: 30_000 });
      return JSON.stringify({ ...r, stderr: r.stderr.slice(0, 200) });
    }
    return 'ok';
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    return `${code}: ${message}`;
  }
}
async function tree(sb: Sandbox): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await sb.list(dir || '/')) {
      out.push(`${dir}/${e.name} ${e.type} ${e.size}`);
      if (e.type === 'directory') await walk(`${dir}/${e.name}`);
    }
  };
  await walk('');
  return out;
}

const open: Sandbox[] = [];
afterAll(() => Promise.all(open.map((sb) => sb.destroy())));
async function pair(): Promise<readonly [Sandbox, Sandbox]> {
  const template = await registerTemplate(smallArtifact(FILES));
  const { bytes, cap } = plainStart();
  const made = [
    await createSandbox({ template, maxFsBytes: MAX }),
    await createSandbox({ snapshot: bytes, maxFsBytes: cap }),
  ] as const;
  open.push(...made);
  return made;
}
// The refusal names the caller's number: the oracle's is its whole cap.
const same = (s: string): string => s.replace(/maxFsBytes \(\d+\)/, 'maxFsBytes (N)');

describe('what one sandbox over a template may not reach', () => {
  it('a file read by the host is the caller’s copy: writing it changes no other sandbox, nor the template', async () => {
    const template = await registerTemplate(smallArtifact(FILES));
    const [a, b] = [await createSandbox({ template }), await createSandbox({ template })];
    open.push(a, b);
    for (const p of ['/node_modules/a/index.js', '/node_modules/a/lib/x.js']) {
      const mine = await a.readFile(p);
      const was = Buffer.from(mine).toString();
      mine.fill(0x58);
      new Uint8Array(mine.buffer).fill(0x58);
      for (const sb of [a, b, await createSandbox({ template })]) {
        expect(Buffer.from(await sb.readFile(p)).toString()).toBe(was);
        open.push(sb);
      }
    }
    // The bytes given to a host write are the sandbox's, not the caller's array.
    const given = enc.encode('given');
    await a.writeFile('/node_modules/a/index.js', given);
    given.fill(0x58);
    expect(Buffer.from(await a.readFile('/node_modules/a/index.js')).toString()).toBe('given');
    await b.writeFile('/workspace/m.cjs', "console.log(require('a'))");
    expect(await b.exec('m.cjs')).toMatchObject({ stdout: 'a\n', exitCode: 0 });
  }, 60_000);

  it('two templates of one id, on one worker at once, stay apart', async () => {
    const make = async (v: string) => {
      const template = await registerTemplate(
        smallArtifact({ 'lib/index.js': `module.exports = '${v}';` }),
      );
      const sb = await createSandbox({ template });
      open.push(sb);
      await sb.writeFile('/workspace/m.cjs', "console.log(require('lib'))");
      return sb;
    };
    const [one, two] = [await make('one'), await make('two')];
    for (let i = 0; i < 3; i++) {
      const [x, y] = await Promise.all([one.exec('m.cjs'), two.exec('m.cjs')]);
      expect([x.stdout, y.stdout]).toEqual(['one\n', 'two\n']);
    }
    for (const [sb, v] of [
      [one, 'one'],
      [two, 'two'],
    ] as const)
      expect(await sb.exec('m.cjs')).toMatchObject({ stdout: `${v}\n`, exitCode: 0 });
  }, 60_000);
});

describe('a run over a template as without one', () => {
  it('60 MiB of its own files are kept where a sandbox without a template keeps them', async () => {
    const template = await registerTemplate(smallArtifact({ 'lib/index.js': '1' }));
    const boxes = [
      await createSandbox({ template, maxFsBytes: 128 << 20 }),
      await createSandbox({ maxFsBytes: 128 << 20 }),
    ];
    open.push(...boxes);
    const runs: string[][] = [];
    for (const sb of boxes) {
      for (const n of ['x', 'y']) await sb.writeFile(`/workspace/${n}`, new Uint8Array(30 << 20));
      await sb.writeFile(
        '/workspace/a.cjs',
        "require('fs').writeFileSync('done', '1'); console.log('ran')",
      );
      const seen: string[] = [];
      for (const memoryLimitMb of [140, 160, 180, 256])
        for (let i = 0; i < 3; i++) {
          const r = await sb.exec('a.cjs', { memoryLimitMb });
          seen.push(`${memoryLimitMb}: ${r.exitCode} ${r.stateRefused ?? r.termination ?? 'kept'}`);
        }
      runs.push(seen);
    }
    expect(runs[0]).toEqual(runs[1]);
    expect(new Set(runs[1]?.map((s) => s.split(' ').slice(1).join(' ')))).toEqual(
      new Set(['0 kept']),
    );
  }, 120_000);

  it('fs.createReadStream, missing files and directories included', async () => {
    const [over, plain] = await pair();
    const seen: string[] = [];
    for (const sb of [over, plain]) {
      await sb.writeFile(
        '/workspace/r.cjs',
        `const fs = require('fs');
for (const p of ['/node_modules/a/index.js', '/node_modules/a', '/node_modules/none', '/workspace/r.cjs'])
  fs.createReadStream(p).on('data', (d) => console.log(p, 'data', String(d).length)).on('error', (e) => console.log(p, e.code, e.name, e.message)).on('end', () => console.log(p, 'end'));`,
      );
      const r = await sb.exec('r.cjs');
      seen.push(JSON.stringify({ ...r, stdout: r.stdout.split('\n').sort() }));
    }
    expect(seen[0]).toBe(seen[1]);
  }, 60_000);

  it('what a host op only read is let go by a killed run too', async () => {
    const [over] = await pair();
    const { index } = registeredTemplate(await registerTemplate(smallArtifact(FILES)));
    const asked: string[] = [];
    const real = index.children;
    (index as { children: typeof real }).children = (p) => {
      asked.push(p);
      return real.call(index, p);
    };
    try {
      await over.list('/node_modules/big');
      await over.writeFile('/workspace/k.cjs', 'for (;;);');
      expect(await over.exec('k.cjs', { timeoutMs: 300 })).toMatchObject({
        termination: 'timeout',
      });
      asked.length = 0;
      await over.list('/node_modules/big');
      expect(asked).toContain('/node_modules/big');
    } finally {
      (index as { children: typeof real }).children = real;
    }
  }, 60_000);

  it('a run killed at its deadline once its writes ran: the same result, both trees as before it', async () => {
    const [over, plain] = await pair();
    // The deadline's moment is the test's (a manual clock, AGENTS.md §Fidelity): due once the
    // guest's worker is filling its 768 MiB, i.e. past its writes. The guest prints nothing: a
    // timeout keeps the output that reached the host by then. KiB of this process's workers.
    const workers = (): number[] => childPids().map((pid) => rssKb(pid) ?? 0);
    const real = globalThis.setTimeout;
    const until = async (ok: () => boolean): Promise<void> => {
      while (!ok()) await new Promise((r) => real(r, 20));
    };
    const DEADLINE = 3_600_123;
    const HELD = 400 << 10;
    const due: (() => void)[] = [];
    globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms !== DEADLINE) return real(fn, ms, ...args);
      due.push(() => fn(...args));
      return real(() => {}, 2 ** 30);
    }) as unknown as typeof setTimeout;
    const seen: string[] = [];
    try {
      for (const sb of [over, plain]) {
        await sb.writeFile(
          '/tmp/k.cjs',
          `const fs = require('fs');
fs.rmSync('/node_modules/a', { recursive: true });
fs.writeFileSync('/node_modules/big/new.js', 'x');
fs.renameSync('/node_modules/b', '/workspace/b');
fs.writeFileSync('/workspace/w.js', 'w');
globalThis.hold = new Uint8Array(768 << 20).fill(1);
for (;;);`,
        );
        const before = await tree(sb);
        // No worker over the line yet (an earlier row's), or the deadline could land before the writes.
        await until(() => workers().every((kib) => kib < HELD));
        const run = sb.exec('/tmp/k.cjs', { memoryLimitMb: 1024, timeoutMs: DEADLINE });
        // physical: observed ~900 MiB held, ~115 MiB before and once freed, margin 2× (HELD)
        await until(() => workers().some((kib) => kib > HELD));
        expect(due).toHaveLength(1);
        due.pop()?.();
        seen.push(JSON.stringify(await run));
        expect(await tree(sb)).toEqual(before);
        seen.push((await tree(sb)).join('\n'));
        // Its memory leaves the worker (freed, or the worker ends) before the next run is read.
        await until(() => workers().every((kib) => kib < HELD));
      }
    } finally {
      globalThis.setTimeout = real;
    }
    expect(seen[0]).toBe('{"stdout":"","stderr":"","exitCode":null,"termination":"timeout"}');
    expect(seen.slice(0, 2)).toEqual(seen.slice(2));
  }, 60_000);
});

describe('a sandbox over a template equals one holding the same files', () => {
  it(`in every one of ${SEEDS} generated sequences of host ops and runs, at and over the cap`, async () => {
    const failed: { seed: number; at: Op; over: string; plain: string }[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const [over, plain] = await pair();
      const ops = sequence(seed);
      let wrong: (typeof failed)[number] | undefined;
      for (const op of ops) {
        const [a, b] = (await Promise.all([apply(over, op), apply(plain, op)])).map(same);
        if (a === b) continue;
        wrong = { seed, at: op, over: `${a}`.slice(0, 300), plain: `${b}`.slice(0, 300) };
        break;
      }
      if (wrong === undefined) {
        const [a, b] = await Promise.all([tree(over), tree(plain)]);
        if (a.join('\n') !== b.join('\n'))
          wrong = {
            seed,
            at: ['tree', ''],
            over: a.join().slice(0, 300),
            plain: b.join().slice(0, 300),
          };
      }
      if (wrong) failed.push(wrong);
      await Promise.all([over.destroy(), plain.destroy()]);
    }
    expect({ failed: failed.length, first: failed.slice(0, 3) }).toEqual({ failed: 0, first: [] });
  }, 600_000);

  it('at the cap: a remove under the template, or a write refused there, and the next run runs', async () => {
    const [over, plain] = await pair();
    for (const sb of [over, plain]) {
      await sb.writeFile('/workspace/a.cjs', "console.log('ran')");
      await sb.writeFile('/workspace/fill', new Uint8Array(56_000));
      await expect(
        sb.writeFile('/node_modules/big/more', new Uint8Array(50_000)),
      ).rejects.toMatchObject({ code: 'ERR_ISOLATE_HOST_SANDBOX_FULL' });
      expect(await sb.exec('a.cjs')).toMatchObject({ exitCode: 0, stdout: 'ran\n' });
      await sb.remove('/node_modules/big/f001.js');
      expect(await sb.exec('a.cjs')).toMatchObject({ exitCode: 0, stdout: 'ran\n' });
      await sb.writeFile('/workspace/small', new Uint8Array(100));
    }
  }, 60_000);

  it('the cap to the byte: what fits without a template fits over one, one byte more on neither', async () => {
    const [over, plain] = await pair();
    const fits: number[] = [];
    for (const sb of [over, plain]) {
      let [low, high] = [0, MAX + 1];
      while (high - low > 1) {
        const mid = (low + high) >> 1;
        const ok = await sb.writeFile('/workspace/x', new Uint8Array(mid)).then(
          () => true,
          () => false,
        );
        if (ok) low = mid;
        else high = mid;
      }
      fits.push(low);
    }
    expect(fits[0]).toBe(fits[1]);
    expect(await over.exec('none.cjs')).toMatchObject({ exitCode: 1 });
    // To the byte: the cap less what is there already (a path of 12, at depth 2).
    // A file record: kind, path length, times (37), mode (2), size (8), path units.
    const least = 37 + 2 + 8 + 2 * 12 + 384 + 8 * 12 + 80 * 2;
    expect(fits[0]).toBe(MAX - emptyBudget() - least);
  }, 60_000);

  it('a run whose guest copies the template by reference is kept, and the next run runs', async () => {
    const name = `${'n'.repeat(40)}/${'f'.repeat(30)}.js`;
    const template = await registerTemplate(smallArtifact({ [name]: 'x' }));
    const sb = await createSandbox({ template, maxFsBytes: 64_000 });
    open.push(sb);
    await sb.writeFile(
      '/workspace/a.cjs',
      `const fs = require('fs'); Uint8Array.prototype.slice = function () { return this; }; Date.now = () => 0;
for (let i = 0; i < 80; i++) fs.copyFileSync('/node_modules/${name}', '/tmp/' + i);`,
    );
    const r = await sb.exec('a.cjs');
    expect(r).toMatchObject({ exitCode: 0 });
    expect(r.stateRefused).toBeUndefined();
    expect(await sb.list('/tmp')).toHaveLength(80);
    await sb.writeFile('/workspace/b.cjs', "console.log('ran')");
    expect(await sb.exec('b.cjs')).toMatchObject({ exitCode: 0, stdout: 'ran\n' });
  }, 60_000);

  it('a template of 12 000 levels registers and opens', async () => {
    const template = await registerTemplate(smallArtifact({ [`${'d/'.repeat(12_000)}f`]: 'x' }));
    const sb = await createSandbox({ template });
    open.push(sb);
    await sb.writeFile('/workspace/a', 'a');
    expect(await sb.list('/node_modules')).toEqual([{ name: 'd', type: 'directory', size: 0 }]);
  }, 120_000);

  // A path-addressed call resolves its path from `/`: one per level made registration quadratic in
  // depth with a heavy constant (30 s at 12 000 levels, the event loop held throughout). Counted on
  // the codec's own class, passed through: the same calls for 3 000 and 12 000 levels.
  it('registering a deeper template makes no more path-addressed calls on its fs', async () => {
    const { MemoryFsSync: Codec } = await loadCodec();
    const proto = Codec.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const methods = Object.getOwnPropertyNames(proto).filter(
      (m) => m !== 'constructor' && m !== 'describe' && typeof proto[m] === 'function',
    );
    const calls: Record<string, number> = {};
    const own = methods.map((m) => [m, proto[m]] as const);
    for (const [m, f] of own)
      proto[m] = function (this: unknown, ...args: unknown[]) {
        calls[m] = (calls[m] ?? 0) + 1;
        return f?.apply(this, args);
      };
    const seen: Record<number, Record<string, number>> = {};
    try {
      for (const levels of [3_000, 12_000]) {
        for (const m of Object.keys(calls)) delete calls[m];
        await registerTemplate(
          smallArtifact({ [`${'d/'.repeat(levels)}f`]: 'x' }, `calls-${levels}`),
        );
        seen[levels] = { ...calls };
      }
    } finally {
      for (const [m, f] of own) proto[m] = f as (...args: unknown[]) => unknown;
    }
    // Per tar entry: the guest dirs and the mount made, each entry made, its mode and times restored.
    const per = { mkdirSync: 5, writeFileSync: 1, chmodSync: 2, restoreStatSync: 2 };
    expect(seen).toEqual({ 3000: per, 12000: per });
  }, 120_000);

  it('a removed root stays removed: what is made after it is what is there', async () => {
    const [over, plain] = await pair();
    const seen: string[] = [];
    for (const sb of [over, plain]) {
      await sb.writeFile(
        '/workspace/a.cjs',
        "const fs = require('fs'); fs.rmSync('/', { recursive: true }); fs.mkdirSync('/node_modules/a', { recursive: true }); fs.writeFileSync('/node_modules/a/n', '1'); console.log(fs.readdirSync('/node_modules'), fs.readdirSync('/node_modules/a'));",
      );
      const r = await sb.exec('a.cjs');
      seen.push(`${r.exitCode} ${r.stdout} ${r.stderr} ${await tree(sb)}`);
      await sb.remove('/');
      await sb.writeFile('/mine/f', '1');
      await sb.writeFile('/w.cjs', "require('fs').renameSync('/mine', '/node_modules')");
      const m = await sb.exec('/w.cjs');
      seen.push(`${m.exitCode} ${m.stderr} ${await tree(sb)}`);
    }
    expect(seen.slice(0, 2)).toEqual(seen.slice(2));
  }, 60_000);

  it('links and modes a run makes carry to the next run and the host as without a template (ADR-0596)', async () => {
    const [over, plain] = await pair();
    const seen: string[] = [];
    for (const sb of [over, plain]) {
      await sb.writeFile(
        '/workspace/make.cjs',
        `const fs = require('fs');
fs.mkdirSync('/node_modules/.bin');
fs.symlinkSync('../a/index.js', '/node_modules/.bin/a');
fs.chmodSync('/node_modules/a/index.js', 0o755);
fs.symlinkSync('/node_modules/a', '/workspace/a');
fs.symlinkSync('missing', '/workspace/dangling');`,
      );
      await sb.writeFile(
        '/workspace/see.cjs',
        `const fs = require('fs');
console.log(require('/node_modules/.bin/a'), fs.readlinkSync('/workspace/a'),
  (fs.statSync('/node_modules/.bin/a').mode & 0o7777).toString(8),
  (fs.statSync('/node_modules/b/index.js').mode & 0o7777).toString(8), fs.readdirSync('/workspace/a/lib'));`,
      );
      const made = await sb.exec('make.cjs');
      const r = await sb.exec('see.cjs');
      seen.push(
        JSON.stringify([
          made,
          r,
          await tree(sb),
          await sb.list('/workspace'),
          Buffer.from(await sb.readFile('/workspace/a/lib/x.js')).toString(),
        ]),
      );
    }
    expect(seen[0]).toBe(seen[1]);
    expect(JSON.parse(seen[0] as string)[1]).toMatchObject({
      stdout: "a /node_modules/a 755 644 [ 'x.js' ]\n",
      exitCode: 0,
    });
  }, 60_000);

  it("a template's links and modes are the sandbox's: its .bin link runs, a mode is kept (ADR-0596)", async () => {
    const template = await registerTemplate(
      smallArtifact({ 'x/cli.js': "module.exports = 'cli';" }, 'linked', {
        modes: { 'x/cli.js': 0o755, x: 0o750 },
        links: { '.bin/x': '../x/cli.js' },
      }),
    );
    const sb = await createSandbox({ template });
    open.push(sb);
    await sb.writeFile(
      '/workspace/see.cjs',
      `const fs = require('fs');
console.log(require('/node_modules/.bin/x'), fs.readlinkSync('/node_modules/.bin/x'),
  (fs.statSync('/node_modules/.bin/x').mode & 0o7777).toString(8),
  (fs.statSync('/node_modules/x').mode & 0o7777).toString(8), fs.lstatSync('/node_modules/.bin/x').isSymbolicLink());`,
    );
    const expected = { stdout: 'cli ../x/cli.js 755 750 true\n', stderr: '', exitCode: 0 };
    expect(await sb.exec('see.cjs')).toEqual(expected);
    // Untouched by the run: still the template's, the next run sees the same.
    expect(await sb.exec('see.cjs')).toEqual(expected);
    expect(await sb.list('/node_modules/.bin')).toEqual([
      { name: 'x', type: 'symlink', size: 11, target: '../x/cli.js' },
    ]);
    expect(Buffer.from(await sb.readFile('/node_modules/.bin/x')).toString()).toBe(
      "module.exports = 'cli';",
    );
  }, 60_000);
});
