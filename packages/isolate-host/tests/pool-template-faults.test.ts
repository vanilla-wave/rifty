/**
 * The template layer's faults at the pool ↔ worker seam (ADR-0572 §1, `fault-classes.md`): the
 * real pool and worker over small packs; writes refused at the worker's stdin handle, frames cut,
 * a worker busy with another call, two templates of one id.
 */
import { ChildProcess } from 'node:child_process';
import { constants } from 'node:os';
import { packTemplate, templateIndex, writeLayeredState } from '@riftydev/isolate-guest';
import { LayeredFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { type CallSpec, Pool } from '../src/pool.ts';
import { KIND, RECYCLE_RSS_BYTES, rssCeilingBytes } from '../src/protocol.ts';
import { MANUAL_CLOCK, MiB, Wire } from './wire.ts';

const BIG = { maxBytes: 1 << 30 };
const enc = new TextEncoder();
const T = { mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0 };

/** A template of one library whose `index.js` exports `value`, as the pool takes it. */
function template(key: string, value: string) {
  const pack = packTemplate([
    { path: '/', dir: true, times: T },
    { path: '/node_modules', dir: true, times: T },
    { path: '/node_modules/lib', dir: true, times: T },
    {
      path: '/node_modules/lib/index.js',
      dir: false,
      bytes: enc.encode(`module.exports = ${JSON.stringify(value)};`),
      times: T,
    },
    { path: '/tmp', dir: true, times: T },
    { path: '/workspace', dir: true, times: T },
  ]);
  const fs = new LayeredFsSync(templateIndex(pack));
  fs.writeFileSync('/workspace/a.js', enc.encode("console.log(require('lib'))"));
  const state = writeLayeredState(fs, BIG);
  const spec: CallSpec = {
    allowSharedArrayBuffer: false,
    code: '',
    timeoutMs: 30_000,
    memoryLimitMb: 128,
    maxOutputBytes: MiB,
    sandbox: {
      path: '/workspace/a.js',
      args: [],
      maxFsBytes: 8 * MiB,
      state: () => state,
      template: { key, pack },
    },
  };
  return { pack, spec };
}

/** `child_process.spawn` creates the stdio pipes in this (untyped) method before it returns. */
const proto = ChildProcess.prototype as ChildProcess & {
  spawn: (this: ChildProcess, ...args: unknown[]) => unknown;
};
interface Spawned {
  readonly child: ChildProcess;
  /** The request lines written (`{` first; `bytes` lines left out), in order. */
  readonly types: string[];
}
/** Workers spawned until `restore()`; worker `i` accepts `accept(i)` stdin writes, then refuses. */
function watch(accept: (i: number) => number = () => Number.POSITIVE_INFINITY) {
  const spawned: Spawned[] = [];
  const real = proto.spawn;
  proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
    const r = real.apply(this, args);
    let left = accept(spawned.length);
    const handle = (
      this.stdin as unknown as { _handle: Record<string, (...a: unknown[]) => number> }
    )._handle;
    for (const name of ['writeBuffer', 'writev', 'writeUtf8String', 'writeLatin1String']) {
      const write = (handle[name] as (...a: unknown[]) => number).bind(handle);
      handle[name] = (...a) => (left-- > 0 ? write(...a) : -constants.errno.ENOBUFS);
    }
    const types: string[] = [];
    const stdin = this.stdin as NodeJS.WritableStream;
    const queue = stdin.write.bind(stdin) as (...a: unknown[]) => boolean;
    stdin.write = ((chunk: Uint8Array, ...rest: unknown[]) => {
      const m = /^\{"type":"(\w+)"/.exec(Buffer.from(chunk.subarray(0, 32)).toString('latin1'));
      if (m && m[1] !== 'bytes') types.push(m[1] as string);
      return queue(chunk, ...rest);
    }) as typeof stdin.write;
    spawned.push({ child: this, types });
    return r;
  };
  return {
    spawned,
    restore: () => {
      proto.spawn = real;
    },
  };
}
const ok = (value: string) => ({ stdout: `${value}\n`, stderr: '', exitCode: 0 });

describe('a template on a worker', () => {
  it('two first runs placed at once on one worker: one template frame, both run', async () => {
    const { spec } = template('t@1', 'one');
    const pool = new Pool();
    const w = watch();
    try {
      const results = await Promise.all([pool.run(spec), pool.run(spec)]);
      for (const r of results) expect(r).toMatchObject(ok('one'));
      expect(w.spawned.map((s) => s.types)).toEqual([['template', 'run', 'run']]);
    } finally {
      w.restore();
    }
  });

  it('two versions of one id on one worker stay apart', async () => {
    const one = template('t@1', 'one');
    const two = template('t@2', 'two');
    const pool = new Pool();
    const w = watch();
    try {
      for (const [t, value] of [
        [one, 'one'],
        [two, 'two'],
        [one, 'one'],
      ] as const)
        expect(await pool.run(t.spec)).toMatchObject(ok(value));
      expect(w.spawned.map((s) => s.types)).toEqual([
        ['template', 'run', 'template', 'run', 'run'],
      ]);
    } finally {
      w.restore();
    }
  });

  for (const [name, accepted] of [
    ['its bytes line refused', 0],
    ['all after its bytes line refused', 1],
  ] as const)
    it(`a template frame cut by a refused write (${name}): the run never reached it, it reruns once with the template`, async () => {
      const { spec } = template('t@1', 'one');
      const pool = new Pool();
      const w = watch((i) => (i === 0 ? accepted : Number.POSITIVE_INFINITY));
      try {
        expect(await pool.run(spec)).toMatchObject(ok('one'));
        expect(w.spawned).toHaveLength(2);
        expect(w.spawned[1]?.types).toEqual(['template', 'run']);
        expect(pool.reruns).toBe(1);
      } finally {
        w.restore();
      }
    });

  it('a worker lost right after its template: the call reruns on one that gets it again', async () => {
    const { spec } = template('t@1', 'one');
    const pool = new Pool();
    const w = watch();
    try {
      const run = pool.run(spec);
      w.spawned[0]?.child.kill('SIGKILL');
      expect(await run).toMatchObject(ok('one'));
      expect(w.spawned[1]?.types).toEqual(['template', 'run']);
    } finally {
      w.restore();
    }
  });
});

describe('a template is no call’s memory (ADR-0563 §5, ADR-0572 §1)', () => {
  const wires: Wire[] = [];
  afterEach(() => {
    for (const w of wires.splice(0)) w.child.kill('SIGKILL');
  });

  it('one arriving at a busy worker does not lose the call already running there', async () => {
    // The real worker; its watchdog samples on SIGUSR2 only, each read seen as it took it.
    const wire = new Wire(['--import', MANUAL_CLOCK], { os: true });
    wires.push(wire);
    wire.run(1, "console.log('a'); setTimeout(() => {}, 2 ** 30)", 32);
    await wire.until(KIND.output, 1);
    // A pack larger than call 1's whole ceiling (256 + 3 × 32 MiB), then a call: once it has run,
    // the pack before it is whole on the worker, held.
    const size = 400;
    wire.write(`${JSON.stringify({ type: 'bytes', bytes: size * MiB })}\n`);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < size; i++) wire.write(piece);
    wire.write(`${JSON.stringify({ type: 'template', key: 'big@1' })}\n`);
    wire.run(2, 'console.log(2)', 16);
    await wire.left(2);
    // The watchdog's read with the pack held: over the ceiling of calls 1 and 2 (256 + 3 × 48 MiB).
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([32, 16]) + 32 * MiB);
    wire.write(`${JSON.stringify({ type: 'cancel', call: 1 })}\n`);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);

  it('an idle worker holding one is not retired for it by the watchdog sample', async () => {
    const wire = new Wire(['--import', MANUAL_CLOCK], { os: true });
    wires.push(wire);
    // A pack past the 256 MiB retire line on its own, held; then a call, which ends the worker idle.
    const size = 400;
    wire.write(`${JSON.stringify({ type: 'bytes', bytes: size * MiB })}\n`);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < size; i++) wire.write(piece);
    wire.write(`${JSON.stringify({ type: 'template', key: 'big@1' })}\n`);
    wire.run(1, 'console.log(1)', 16);
    await wire.left(1);
    // One idle sample: its read, pack included, is over the 256 MiB retire line; the worker's own
    // RSS is not.
    expect(await wire.sample()).toBeGreaterThan(RECYCLE_RSS_BYTES);
    // A retire it decided is written before the next call's frames.
    wire.run(2, 'console.log(2)', 16);
    await wire.left(2);
    const kinds = wire.frames.map(
      (f) => `${Object.entries(KIND).find(([, k]) => k === f.kind)?.[0]}:${f.call}`,
    );
    expect(kinds).toEqual(['output:1', 'exit:1', 'gone:1', 'output:2', 'exit:2', 'gone:2']);
  }, 60_000);
});
