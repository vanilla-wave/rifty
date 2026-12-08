/**
 * The template layer (ADR-0572): over the four-library artifact, through the public API with the
 * real pool and workers, what crosses to a worker and what stays. The template reaches a worker
 * once, as bytes; a warm `exec` carries only the sandbox's own state; a worker holding a template
 * is not retired for it; a lost worker's rerun gets it again; nothing writes the shared pack.
 */
import { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  packTemplate,
  snapshotFs,
  templateIndex,
  writeLayeredState,
} from '@riftydev/isolate-guest';
import { LayeredFsSync, MemoryFsSync } from '@riftydev/vfs/internal';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type ExecResult,
  createSandbox,
  poolReruns,
  registerTemplate,
  runCode,
} from '../src/index.ts';
import { sharedPool } from '../src/pool.ts';
import { FRAME_CHANNEL_FD, FrameReader, KIND } from '../src/protocol.ts';
import { registeredTemplate } from '../src/template.ts';
import { nextFrame, workers } from './support.ts';
import { closeRegistry, libraryArtifact } from './template-artifact.ts';

const LONG = { timeout: 600_000 };
afterAll(closeRegistry);
workers();

/** `child_process.spawn` creates the stdio pipes in this (untyped) method before it returns. */
const proto = ChildProcess.prototype as ChildProcess & {
  spawn: (this: ChildProcess, ...args: unknown[]) => unknown;
};
interface Seen {
  readonly child: ChildProcess;
  /** Each request line the pool wrote, parsed, with the bytes declared and written before it. */
  readonly requests: { type: string; key?: string; bytes: number; sent: number }[];
}
/** Records every worker spawned until `restore()` and what the pool writes to its stdin. */
function watchWorkers(): { workers: Seen[]; restore(): void } {
  const workers: Seen[] = [];
  const real = proto.spawn;
  proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
    const r = real.apply(this, args);
    const seen: Seen = { child: this, requests: [] };
    let body = { bytes: 0, sent: 0 };
    workers.push(seen);
    const stdin = this.stdin as NodeJS.WritableStream;
    const write = stdin.write.bind(stdin) as (...a: unknown[]) => boolean;
    stdin.write = ((chunk: Uint8Array, ...rest: unknown[]) => {
      if (body.sent < body.bytes) body.sent += chunk.byteLength;
      else {
        const line = JSON.parse(Buffer.from(chunk).toString('utf8')) as {
          type: string;
          key?: string;
          bytes?: number;
        };
        if (line.type === 'bytes') body = { bytes: line.bytes ?? 0, sent: 0 };
        else {
          seen.requests.push({ type: line.type, key: line.key, ...body });
          body = { bytes: 0, sent: 0 };
        }
      }
      return write(chunk, ...rest);
    }) as typeof stdin.write;
    return r;
  };
  return {
    workers,
    restore: () => {
      proto.spawn = real;
    },
  };
}

/** When each `retire` frame of any worker this file's pool spawned arrived, whichever test spawned it. */
const retired: number[] = [];
{
  const real = proto.spawn;
  proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
    const r = real.apply(this, args);
    const reader = new FrameReader(() => 2 ** 31);
    this.stdio[FRAME_CHANNEL_FD]?.on('data', (chunk: Buffer) => {
      reader.push(chunk, (kind) => {
        if (kind === KIND.retire) retired.push(performance.now());
        return undefined;
      });
    });
    return r;
  };
}

let registered: Promise<{ id: string; version: string }> | undefined;
const identity = (): Promise<{ id: string; version: string }> => {
  registered ??= libraryArtifact().then((a) => registerTemplate(a.archive));
  return registered;
};
/** A run that ended on its own with its state kept (`toMatchObject` misses an absent field). */
const ran = (r: ExecResult): void =>
  expect({
    exitCode: r.exitCode,
    refused: r.stateRefused,
    ended: r.termination,
    stderr: r.stderr,
  }).toEqual({
    exitCode: 0,
    refused: undefined,
    ended: undefined,
    stderr: '',
  });
const T = { mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0 };
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

describe('the template layer on the wire (ADR-0572 §1, §5)', () => {
  it(
    'reaches a worker once, as bytes; each run carries only its sandbox’s own state',
    LONG,
    async () => {
      const id = await identity();
      const { pack } = registeredTemplate(id);
      const watch = watchWorkers();
      try {
        const a = await createSandbox({ template: id });
        const b = await createSandbox({ template: id });
        await a.writeFile('/workspace/e.js', '');
        await b.writeFile('/workspace/e.js', "require('pdf-lib'); console.log('ok')");
        for (const sb of [a, b, a, b]) ran(await sb.exec('e.js'));
        await Promise.all([a.destroy(), b.destroy()]);
        const requests = watch.workers.flatMap((w) => w.requests);
        const templates = requests.filter((r) => r.type === 'template');
        const runs = requests.filter((r) => r.type === 'run');
        // One worker served the four runs in a row: one template request, the whole pack.
        expect({ workers: watch.workers.length, templates: templates.length }).toEqual({
          workers: 1,
          templates: 1,
        });
        expect(templates[0]).toMatchObject({ key: expect.any(String), bytes: pack.byteLength });
        expect(templates[0]?.sent).toBe(pack.byteLength);
        // A run's request: the sandbox's own state, nothing of the template's 86 MB.
        expect(runs).toHaveLength(4);
        for (const r of runs) {
          expect(r.bytes).toBeGreaterThan(0);
          expect(r.bytes).toBeLessThan(64 * 1024);
        }
      } finally {
        watch.restore();
      }
    },
  );

  it('a worker that ran over a template is not retired for holding it', LONG, async () => {
    const id = await identity();
    const watch = watchWorkers();
    try {
      const start = performance.now();
      const sb = await createSandbox({ template: id });
      await sb.writeFile('/workspace/e.js', "require('docx'); require('exceljs')");
      for (let i = 0; i < 5; i++) ran(await sb.exec('e.js'));
      await sb.destroy();
      // A retire judged once the last isolate settled comes after its run's result: a call placed
      // next on that worker is read only once it judged (stdin paused while it settles), and its
      // frames come after that retire.
      expect(await runCode('')).toMatchObject({ exitCode: 0 });
      // No worker retired, the warm one an earlier test left included: this worker's own RSS over
      // these runs stays under 256 MiB (190–192 MiB on CI, linux-x64); the template it holds and the
      // copy each run's isolate had are not its own (ADR-0572 §1). So every run on one worker.
      expect(retired.filter((t) => t > start)).toEqual([]);
      expect(watch.workers.length).toBeLessThanOrEqual(1);
      for (const w of watch.workers) expect(w.child.exitCode).toBeNull();
    } finally {
      watch.restore();
    }
  });

  it('a lost worker’s run reruns on a worker that gets the template again', LONG, async () => {
    const id = await identity();
    const sb = await createSandbox({ template: id });
    await sb.writeFile(
      '/workspace/w.js',
      "require('pdf-lib'); console.log('r'); setTimeout(() => require('fs').writeFileSync('/workspace/done', 'y'), 1500)",
    );
    const watch = watchWorkers();
    try {
      const before = poolReruns();
      const printed = nextFrame('output');
      const run = sb.exec('w.js', { timeoutMs: 60_000 });
      // Mid-run (it printed; its timer is 1.5 s out): its worker — the warm one, or one new — is lost.
      (await printed).child.kill('SIGKILL');
      ran(await run);
      expect(poolReruns() - before).toBe(1);
      expect(new TextDecoder().decode(await sb.readFile('/workspace/done'))).toBe('y');
      // Its solo worker got the template before the run.
      const solo = watch.workers.at(-1);
      expect(solo?.requests.map((r) => r.type)).toEqual(['template', 'run']);
    } finally {
      watch.restore();
      await sb.destroy();
    }
  });

  it('sandboxes over one template share its pack, and nothing writes it', LONG, async () => {
    const id = await identity();
    const { pack, index } = registeredTemplate(id);
    const before = sha(pack);
    const sandboxes = await Promise.all([0, 1, 2].map(() => createSandbox({ template: id })));
    const [a, b, c] = sandboxes as [
      (typeof sandboxes)[number],
      (typeof sandboxes)[number],
      (typeof sandboxes)[number],
    ];
    await a.writeFile('/node_modules/pdf-lib/package.json', 'changed');
    await b.remove('/node_modules/docx');
    await c.writeFile(
      '/workspace/m.js',
      "const fs = require('fs'); fs.writeFileSync('/node_modules/exceljs/package.json', 'guest'); fs.rmSync('/node_modules/pptxgenjs', { recursive: true })",
    );
    ran(await c.exec('m.js'));
    const pkg = async (sb: (typeof sandboxes)[number], p: string) =>
      new TextDecoder().decode(await sb.readFile(p));
    expect(await pkg(a, '/node_modules/pdf-lib/package.json')).toBe('changed');
    expect(await pkg(b, '/node_modules/pdf-lib/package.json')).not.toBe('changed');
    expect((await b.list('/node_modules')).some((e) => e.name === 'docx')).toBe(false);
    expect((await a.list('/node_modules')).some((e) => e.name === 'docx')).toBe(true);
    expect(await pkg(c, '/node_modules/exceljs/package.json')).toBe('guest');
    expect(await pkg(a, '/node_modules/exceljs/package.json')).not.toBe('guest');
    // The template's own bytes and index, as registered.
    expect(sha(pack)).toBe(before);
    expect(index.get('/node_modules/pptxgenjs')?.dir).toBe(true);
    await Promise.all(sandboxes.map((sb) => sb.destroy()));
  });
});

describe('the cap over a template (README §Sandbox template, Limits)', () => {
  it(
    'is what it was without the layer: removing the template’s files frees their room',
    LONG,
    async () => {
      const id = await identity();
      const sb = await createSandbox({ template: id, maxFsBytes: 2 << 20 });
      try {
        await sb.writeFile('/workspace/a', new Uint8Array(1 << 20));
        const over = sb.writeFile('/workspace/b', new Uint8Array(1 << 20));
        await expect(over).rejects.toMatchObject({ code: 'ERR_ISOLATE_HOST_SANDBOX_FULL' });
        await sb.remove('/node_modules');
        await sb.writeFile('/workspace/b', new Uint8Array(1 << 20));
        await sb.writeFile('/workspace/c', new Uint8Array(30 << 20));
      } finally {
        await sb.destroy();
      }
    },
  );
});

describe('a worker that hands back a state of its own making (ADR-0572 §5)', () => {
  it('is refused by name and changes nothing, whatever the bytes', LONG, async () => {
    const id = await identity();
    const { pack, index } = registeredTemplate(id);
    const sb = await createSandbox({ template: id });
    await sb.writeFile('/workspace/a.js', '');
    const pool = sharedPool();
    const real = pool.run;
    /** The sandbox's next run ends with these bytes as its state frame's. */
    const forge = (make: (end: Uint8Array) => Uint8Array) => {
      pool.run = (spec, onStart) =>
        real.call(pool, spec, onStart).then((r) => ({ ...r, state: make(r.state as Uint8Array) }));
    };
    const other = new LayeredFsSync(
      templateIndex(
        packTemplate([
          { path: '/', dir: true, times: T },
          { path: '/evil', dir: true, times: T },
        ]),
      ),
    );
    const forged: [string, (end: Uint8Array) => Uint8Array, string?][] = [
      ['nothing', () => new Uint8Array(0)],
      ['noise', () => new Uint8Array(4096).fill(0xa5)],
      ['the template itself', () => pack],
      ['more than the cap', () => new Uint8Array(200 << 20), 'ERR_FS_SNAPSHOT_TOO_LARGE'],
      [
        'a plain snapshot',
        () => snapshotFs(new MemoryFsSync(), { template: null, maxBytes: 1 << 20 }),
      ],
      ['a state over another template', () => writeLayeredState(other, { maxBytes: 1 << 20 })],
      ['a truncated state', (end) => end.subarray(0, end.byteLength - 1)],
      ['a state and a byte', (end) => Uint8Array.from([...end, 0])],
    ];
    try {
      for (const [name, make, code = 'ERR_FS_SNAPSHOT_CORRUPT'] of forged) {
        forge(make);
        const r = await sb.exec('a.js');
        expect(r.stateRefused, name).toBe(code);
        expect(
          (await sb.list('/')).map((e) => e.name),
          name,
        ).toEqual(['node_modules', 'tmp', 'workspace']);
      }
      pool.run = real;
      ran(await sb.exec('a.js'));
      expect(index.get('/evil')).toBeUndefined();
    } finally {
      pool.run = real;
      await sb.destroy();
    }
  });
});
