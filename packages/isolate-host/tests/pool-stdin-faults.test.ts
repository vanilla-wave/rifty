/**
 * The worker's stdin (consumer → worker requests) under a write that fails. First the
 * real case (four ~136 MiB states at once: Node refused the queued writes `ENOBUFS`),
 * then faults injected at the libuv handle of the real worker's stdin: a refused write
 * returns an errno as libuv would. The pool, the protocol and the worker are real.
 */
import { ChildProcess } from 'node:child_process';
import { constants } from 'node:os';
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.ts';
import { type CallSpec, Pool } from '../src/pool.ts';
import { workers } from './support.ts';

interface Sandbox {
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  snapshot(): Promise<Uint8Array>;
  destroy(): Promise<void>;
}
const createSandbox = (): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: () => Promise<Sandbox> }).createSandbox();
workers();

const WRITES = [
  'writeUtf8String',
  'writeLatin1String',
  'writeAsciiString',
  'writeUcs2String',
  'writeBuffer',
  'writev',
] as const;
type Handle = Record<(typeof WRITES)[number], (...args: unknown[]) => number>;
/** `child_process.spawn` creates the stdio pipes in this (untyped) method before it returns. */
const proto = ChildProcess.prototype as ChildProcess & {
  spawn: (this: ChildProcess, ...args: unknown[]) => unknown;
};

interface Spawned {
  readonly child: ChildProcess;
  /** What each `stdin.write` of the pool was given: `string` or `bytes`. */
  readonly chunks: string[];
  /** Writes that reached its stdin's handle. */
  handled(): number;
  /** From now on `after` more writes pass, then each is refused. */
  refuse(after?: number): void;
}

/**
 * Until `restore()`: each worker spawned gets a stdin that accepts `accept(i)` writes
 * (i = its spawn index), then refuses each with `errno` (ENOBUFS).
 */
function hookSpawns(
  accept: (i: number) => number,
  errno: keyof typeof constants.errno = 'ENOBUFS',
): { spawned: Spawned[]; restore(): void } {
  const spawned: Spawned[] = [];
  const real = proto.spawn;
  proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
    const r = real.apply(this, args);
    let left = accept(spawned.length);
    let handled = 0;
    // Before the pool's first write: every write of this worker's stdin passes here.
    const handle = (this.stdin as unknown as { _handle: Handle })._handle;
    for (const name of WRITES) {
      const write = handle[name].bind(handle);
      handle[name] = (...a) => {
        handled++;
        return left-- > 0 ? write(...a) : -constants.errno[errno];
      };
    }
    const chunks: string[] = [];
    const stdin = this.stdin as NodeJS.WritableStream;
    const queue = stdin.write.bind(stdin) as (...a: unknown[]) => boolean;
    stdin.write = ((chunk: unknown, ...rest: unknown[]) => {
      chunks.push(typeof chunk === 'string' ? 'string' : 'bytes');
      return queue(chunk, ...rest);
    }) as typeof stdin.write;
    spawned.push({
      child: this,
      chunks,
      handled: () => handled,
      refuse: (after = 0) => {
        left = after;
      },
    });
    return r;
  };
  return {
    spawned,
    restore: () => {
      proto.spawn = real;
    },
  };
}

/** Runs `start` under `hookSpawns`; the one worker it spawns accepts `accept` writes. */
function onNextWorker<T>(
  start: () => T,
  accept = Number.POSITIVE_INFINITY,
  errno?: keyof typeof constants.errno,
): Spawned & { started: T } {
  const hook = hookSpawns(() => accept, errno);
  let started: T;
  try {
    started = start();
  } finally {
    hook.restore();
  }
  const [worker] = hook.spawned;
  if (worker === undefined || hook.spawned.length > 1)
    throw new Error(`onNextWorker: ${hook.spawned.length} workers spawned`);
  return { ...worker, started };
}

const spec: CallSpec = {
  allowSharedArrayBuffer: false,
  code: '',
  timeoutMs: 30_000,
  memoryLimitMb: 128,
  maxOutputBytes: 1 << 20,
};
/** The workers spawned since `from` (`workers().length` then), once the first has closed. */
async function afterFirstClosed(from: number) {
  const [first] = workers().slice(from);
  await first?.closed;
  return workers().slice(from);
}

/** A real sandbox state of ~7 MiB and its entry. */
async function bigState(): Promise<{ state: Uint8Array; run: CallSpec }> {
  const sb = await createSandbox();
  try {
    await sb.writeFile('big', new Uint8Array(7 << 20));
    await sb.writeFile('a.js', "console.log(require('fs').statSync('big').size)");
    const state = await sb.snapshot();
    return {
      state,
      run: {
        ...spec,
        sandbox: { path: '/workspace/a.js', args: [], maxFsBytes: 16 << 20, state: () => state },
      },
    };
  } finally {
    await sb.destroy();
  }
}
const BIG_RUN = { stdout: `${7 << 20}\n`, stderr: '', exitCode: 0 };
const ENOBUFS = { code: 'ENOBUFS', syscall: 'write', message: 'write ENOBUFS' };

describe('four large states placed at once on one worker', () => {
  it('reach it: one worker serves all four, none rerun or rejected', async () => {
    // 4 × 136 MiB queued behind the first write (as base64 strings, 181 MiB each, Node's
    // `writev` refused them all past 682 MiB: `write ENOBUFS`, the strings' worst-case UTF-8
    // size over INT_MAX). Zero bytes are no snapshot: the worker refuses them only once the
    // whole request arrived; each of the four gets what the same state gets alone.
    const state = new Uint8Array(136 << 20);
    const run: CallSpec = {
      ...spec,
      timeoutMs: 120_000,
      memoryLimitMb: 512,
      sandbox: { path: '/workspace/a.js', args: [], maxFsBytes: 160 << 20, state: () => state },
    };
    const alone = await new Pool().run(run);
    expect(alone).toMatchObject({ exitCode: null, stateRefused: expect.any(String) });
    const pool = new Pool();
    // Every worker spawned meanwhile counted (none refuses): a rerun would spawn its solo.
    const hook = hookSpawns(() => Number.POSITIVE_INFINITY);
    try {
      const results = await Promise.all([0, 1, 2, 3].map(() => pool.run(run)));
      expect(results).toEqual(Array(4).fill(alone));
      expect(hook.spawned).toHaveLength(1);
    } finally {
      hook.restore();
    }
  }, 180_000);
});

describe('a state past what one string can hold', () => {
  it('reaches its worker whole: 400 MiB, over the ~384 MiB a base64 line ended at, is refused for what it is, not lost', async () => {
    // Zero bytes are no snapshot. As base64 in one line past V8's string limit (536 870 888 chars)
    // the worker died on it and the call came back `ERR_ISOLATE_HOST_WORKER_LOST`, rerun once.
    const state = new Uint8Array(400 << 20);
    const pool = new Pool();
    const result = await pool.run({
      ...spec,
      timeoutMs: 120_000,
      memoryLimitMb: 1500,
      sandbox: { path: '/workspace/a.js', args: [], maxFsBytes: 900 << 20, state: () => state },
    });
    expect(result).toMatchObject({
      exitCode: null,
      stateRefused: 'ERR_ISOLATE_HOST_SANDBOX_RESTORE',
    });
    expect(pool.reruns).toBe(0);
  }, 180_000);
});

describe("what the pool queues to a worker's stdin", () => {
  it("is bytes only: a request, a sandbox run and a cancel (no string reaches Node's INT_MAX / 3 bound)", async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const { started, chunks } = onNextWorker(() =>
      pool.run({ ...spec, code: "console.log('one')" }),
    );
    await expect(started).resolves.toMatchObject({ stdout: 'one\n' });
    await expect(pool.run(run)).resolves.toMatchObject(BIG_RUN);
    // Its deadline sends `cancel`.
    await expect(pool.run({ ...spec, timeoutMs: 300, code: 'for (;;) {}' })).resolves.toMatchObject(
      { termination: 'timeout' },
    );
    // 1 + (bytes line, state, its line) + 1 + its cancel.
    expect(chunks).toHaveLength(6);
    expect(new Set(chunks)).toEqual(new Set(['bytes']));
  });
});

describe("a write the worker's stdin refuses", () => {
  it('rejects the call it cut, by name: no silent rerun', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const before = workers().length;
    // The state's bytes line is accepted; the bytes and the request's line are refused.
    const { started } = onNextWorker(() => pool.run(run), 1);
    await expect(started).rejects.toMatchObject(ENOBUFS);
    // That worker ended (it can read no further request); past its close, no solo rerun spawned.
    expect(await afterFirstClosed(before)).toHaveLength(1);
    await expect(pool.run(run)).resolves.toMatchObject(BIG_RUN);
  });

  /** A run whose worker's `k`-th handle write fails (1: the bytes line, 2: the state, 3: the line); `half`: after part of it went out. */
  async function failingAt(k: number, half = false) {
    const { run } = await bigState();
    const pool = new Pool();
    const before = workers().length;
    let writes = 0;
    const real = proto.spawn;
    let first = true;
    proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
      const r = real.apply(this, args);
      if (!first) return r;
      first = false;
      const handle = (this.stdin as unknown as { _handle: Handle })._handle;
      const writeBuffer = handle.writeBuffer.bind(handle);
      handle.writeBuffer = (req: unknown, bytes: unknown, ...rest: unknown[]) => {
        if (++writes !== k) return writeBuffer(req, bytes, ...rest);
        if (half)
          writeBuffer(
            req,
            (bytes as Uint8Array).subarray(0, (bytes as Uint8Array).byteLength >> 1),
            ...rest,
          );
        return -constants.errno.ENOBUFS;
      };
      return r;
    };
    let call: Promise<unknown>;
    try {
      call = pool.run(run);
    } finally {
      proto.spawn = real;
    }
    return { pool, run, call, before, writes: () => writes };
  }

  it('rejects the call whose state it cut midway: part of the bytes on the worker, then a failure', async () => {
    const { pool, run, call, before } = await failingAt(2, true);
    await expect(call).rejects.toMatchObject(ENOBUFS);
    // Its worker ended (half a request on its stdin); past its close, no solo rerun spawned.
    expect(await afterFirstClosed(before)).toHaveLength(1);
    await expect(pool.run(run)).resolves.toMatchObject(BIG_RUN);
  });

  it('rejects the call whose last write, its line, alone failed: its state is on the worker, its request is not', async () => {
    const { pool, run, call, before, writes } = await failingAt(3);
    await expect(call).rejects.toMatchObject(ENOBUFS);
    expect(writes()).toBeGreaterThanOrEqual(3);
    expect(await afterFirstClosed(before)).toHaveLength(1);
    await expect(pool.run(run)).resolves.toMatchObject(BIG_RUN);
  });

  it('reruns a sandbox run whose first write, the bytes line, alone failed: nothing of it reached the worker', async () => {
    const { pool, call, before } = await failingAt(1);
    await expect(call).resolves.toMatchObject(BIG_RUN);
    expect(pool.reruns).toBe(1);
    // Its worker and the solo that ran it, nothing more; both end (the solo with its one call).
    const spawned = await afterFirstClosed(before);
    expect(spawned).toHaveLength(2);
    await Promise.all(spawned.map((w) => w.closed));
  });

  it('only the call it cut rejects: one sent whole and one not sent at all rerun, each its own result once', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const {
      started: sent,
      refuse,
      handled,
    } = onNextWorker(() =>
      pool.run({ ...spec, code: "setTimeout(() => console.log('sent'), 500)" }),
    );
    // Its request is whole on the handle already (a written stdin pipe takes it in the call).
    expect(handled()).toBe(1);
    // The cut call's bytes line passes, the rest of it is refused; the next call's
    // request, queued behind them in the same tick, reaches nothing of the worker.
    refuse(1);
    const cut = pool.run(run);
    const unsent = pool.run({ ...spec, code: "console.log('unsent')" });
    await expect(cut).rejects.toMatchObject(ENOBUFS);
    await expect(sent).resolves.toEqual({ stdout: 'sent\n', stderr: '', exitCode: 0 });
    await expect(unsent).resolves.toEqual({ stdout: 'unsent\n', stderr: '', exitCode: 0 });
  });

  it('a call lost with that worker carries the failure in its loss reason', async () => {
    const pool = new Pool();
    // Its one write is refused: nothing reached the worker, so it reruns — past its deadline.
    const { started } = onNextWorker(
      () =>
        pool.run({ ...spec, timeoutMs: 4000, code: "setTimeout(() => console.log('late'), 8000)" }),
      0,
    );
    await expect(started).rejects.toMatchObject({
      code: 'ERR_ISOLATE_HOST_WORKER_LOST',
      message: expect.stringMatching(
        /after its stdin failed \(write ENOBUFS\); its rerun did not finish within timeoutMs$/,
      ),
    });
  });

  it('a refused cancel loses that worker: the timed-out call settles once, its neighbour reruns', async () => {
    const pool = new Pool();
    // Both requests go whole; from then on the worker's stdin refuses (EIO): the timed-out
    // call's `cancel` is the first write it refuses.
    const hook = hookSpawns(() => Number.POSITIVE_INFINITY, 'EIO');
    try {
      const neighbour = pool.run({ ...spec, code: "setTimeout(() => console.log('n'), 1500)" });
      const timedOut = pool.run({ ...spec, timeoutMs: 300, code: 'for (;;) {}' });
      const [worker] = hook.spawned;
      worker?.refuse();
      const outcomes: unknown[] = [];
      timedOut.then(
        (r) => outcomes.push(r),
        (e) => outcomes.push(e),
      );
      await expect(timedOut).resolves.toMatchObject({ exitCode: null, termination: 'timeout' });
      await expect(neighbour).resolves.toEqual({ stdout: 'n\n', stderr: '', exitCode: 0 });
      expect(outcomes).toHaveLength(1);
      // That worker, then the neighbour's solo rerun; on that worker: two requests, the cancel.
      expect(hook.spawned).toHaveLength(2);
      expect(worker?.chunks).toEqual(['bytes', 'bytes', 'bytes']);
      expect(worker?.child.exitCode !== null || worker?.child.signalCode !== null).toBe(true);
    } finally {
      hook.restore();
    }
  });

  it("a rerun's request refused on its solo worker rejects LOST, naming the failure", async () => {
    const { run } = await bigState();
    const pool = new Pool();
    // The first worker takes writes; the solo rerun's accepts its request's bytes line only.
    const hook = hookSpawns((i) => (i === 0 ? Number.POSITIVE_INFINITY : 1));
    try {
      const started = pool.run(run);
      hook.spawned[0]?.child.kill('SIGKILL');
      await expect(started).rejects.toMatchObject({
        code: 'ERR_ISOLATE_HOST_WORKER_LOST',
        message: expect.stringMatching(/; its rerun could not be sent \(write ENOBUFS\)$/),
      });
      expect(hook.spawned).toHaveLength(2);
    } finally {
      hook.restore();
    }
  });
});

describe('a worker that died meanwhile surfaces through its exit (no rejection)', () => {
  it('killed while its request is written: the call reruns and resolves', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const { started, child: worker } = onNextWorker(() => pool.run(run));
    const errors: string[] = [];
    worker.stdin?.on('error', (e: NodeJS.ErrnoException) => errors.push(String(e.code)));
    worker.kill('SIGKILL');
    await expect(started).resolves.toMatchObject(BIG_RUN);
    // A race decides how its stdin ends: EPIPE (its end closed first), ECANCELED (its exit
    // closed ours under a pending write) or no error (ours closed with nothing in flight);
    // each is pinned below.
    expect(errors.filter((e) => e !== 'EPIPE' && e !== 'ECANCELED')).toEqual([]);
    expect(errors.length).toBeLessThanOrEqual(1);
  });

  it('our end closed with no error (as at its exit): the call reruns and resolves', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const { started, child } = onNextWorker(() => pool.run(run));
    child.stdin?.destroy();
    await expect(started).resolves.toMatchObject(BIG_RUN);
  });

  // Each code a gone worker's stdin fails with, refused at the handle (the worker then
  // reads its end of input and dies): the call reruns, as for any lost worker.
  for (const errno of ['EPIPE', 'ECONNRESET', 'ECANCELED'] as const)
    it(`a write failing ${errno}: the call reruns and resolves`, async () => {
      const { run } = await bigState();
      const pool = new Pool();
      const { started } = onNextWorker(() => pool.run(run), 1, errno);
      await expect(started).resolves.toMatchObject(BIG_RUN);
    });
});

describe('poolReruns counts a rerun once its request reached its solo worker whole (ADR-0563 §6)', () => {
  it('a rerun refused on its solo worker ran nothing: not counted', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const hook = hookSpawns((i) => (i === 0 ? Number.POSITIVE_INFINITY : 1));
    try {
      const started = pool.run(run);
      hook.spawned[0]?.child.kill('SIGKILL');
      await expect(started).rejects.toMatchObject({ code: 'ERR_ISOLATE_HOST_WORKER_LOST' });
      // Its solo worker started (two spawns) and took the bytes line, not the state.
      expect({ spawned: hook.spawned.length, reruns: pool.reruns }).toEqual({
        spawned: 2,
        reruns: 0,
      });
    } finally {
      hook.restore();
    }
  });

  it('a rerun whose request went through is counted once', async () => {
    const { run } = await bigState();
    const pool = new Pool();
    const { started, child: worker } = onNextWorker(() => pool.run(run));
    worker.kill('SIGKILL');
    await expect(started).resolves.toMatchObject(BIG_RUN);
    expect(pool.reruns).toBe(1);
  });
});
