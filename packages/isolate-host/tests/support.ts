import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll } from 'vitest';
import type { NodeCliEvalRawOutcome } from '../../../tools/node-parity-runner/src/node-cli-eval.ts';
import type { ExecResult } from '../src/index.ts';
import { FRAME_CHANNEL_FD, KIND } from '../src/protocol.ts';

/** What a child left: its output, as text, and how it ended. */
export interface ChildOutcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
}

/**
 * Process groups of live children: what a row or hook that timed out left is killed at the file's
 * end. Not after each row: `it.concurrent` rows share the file, their children still running.
 */
const groups = new Set<number>();
afterAll(() => {
  for (const pid of groups) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // ESRCH: the group already ended
    }
  }
  groups.clear();
});

/**
 * `command args` to its end, async: a sync child (`spawnSync`, `execFileSync`) runs before the
 * row's timeout is armed (Vitest arms it once the row's synchronous prefix returns), so the bound
 * could not fire over it. Own process group, killed with what it spawned if still running at the file's end.
 */
export async function childRun(
  command: string,
  args: readonly string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    /** `'ignore'`: stdin is `/dev/null`. Default, as `spawnSync`'s: a pipe, `input` then its end. */
    stdin?: 'pipe' | 'ignore';
    input?: string | Uint8Array;
    /** As `spawnSync`'s: the child is sent SIGTERM past it. */
    timeout?: number;
  } = {},
): Promise<ChildOutcome> {
  // spawn, not execFile: execFile drops `detached`.
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout,
    detached: true,
    stdio: [options.stdin ?? 'pipe', 'pipe', 'pipe'],
  });
  const pid = child.pid;
  if (pid !== undefined) groups.add(pid);
  // EPIPE (a child that ends before reading it all) is no error, as `spawnSync`'s.
  child.stdin?.on('error', () => {}).end(options.input);
  let stdout = '';
  let stderr = '';
  child.stdout?.setEncoding('utf8').on('data', (s: string) => {
    stdout += s;
  });
  child.stderr?.setEncoding('utf8').on('data', (s: string) => {
    stderr += s;
  });
  try {
    const [status, signal] = (await once(child, 'close')) as [number | null, NodeJS.Signals | null];
    return { stdout, stderr, status, signal };
  } finally {
    if (pid !== undefined) groups.delete(pid);
  }
}

/** `node args` by this very Node executable (`childRun`). */
export const nodeRun = (
  args: readonly string[],
  options?: Parameters<typeof childRun>[2],
): Promise<ChildOutcome> => childRun(process.execPath, args, options);

/** `childRun`'s stdout; a non-zero end throws with its stderr, as `execFileSync` would. */
export async function childOut(
  command: string,
  args: readonly string[],
  options?: Parameters<typeof childRun>[2],
): Promise<string> {
  const r = await childRun(command, args, options);
  if (r.status !== 0)
    throw new Error(`${command} ${args.join(' ')}: ${r.status ?? r.signal}\n${r.stderr}`);
  return r.stdout;
}

/** The live oracle: `node -e <code>` by this very Node executable, empty env, fresh cwd. */
export async function nodeEval(
  code: string,
  flags: readonly string[] = [],
): Promise<NodeCliEvalRawOutcome> {
  const cwd = mkdtempSync(join(tmpdir(), 'isolate-host-oracle-'));
  try {
    const r = await nodeRun([...flags, '-e', code], {
      cwd,
      env: {},
      stdin: 'ignore',
      timeout: 30_000,
    });
    return { stdout: r.stdout, stderr: r.stderr, frames: [], code: r.status, signal: r.signal };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** Direct children of `pid` (POSIX `ps`), without the `ps` probe itself. */
export function childPids(pid = process.pid): number[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' });
  const pids: number[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m && Number(m[2]) === pid && !(m[3] ?? '').startsWith('ps ')) pids.push(Number(m[1]));
  }
  return pids;
}

/** The only child of this process, once there is exactly one. */
export function soleChild(): number | undefined {
  const pids = childPids();
  return pids.length === 1 ? pids[0] : undefined;
}

/** The environment block of a live process: Linux `/proc/<pid>/environ`, macOS `ps eww`. */
export function processEnvironment(pid: number): string {
  if (process.platform === 'linux') return readFileSync(`/proc/${pid}/environ`, 'utf8');
  return execFileSync('ps', ['eww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
}

export function processCommand(pid: number): string {
  return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim();
}

export async function waitFor<T>(probe: () => T | undefined, ms: number): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`waitFor: nothing within ${ms} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Resident set size of a live process in KiB (`ps -o rss=`), or null once it is gone. */
export function rssKb(pid: number): number | null {
  try {
    const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    return out === '' ? null : Number(out);
  } catch {
    return null;
  }
}

const DIST_INDEX = new URL('../dist/index.js', import.meta.url).href;

/**
 * `consumer` body code: each worker channel's frames as `kind:call`, in order, as the pool has read
 * them — `frames()` the first channel's, `framesOf(i)` the i-th's (in order of first data).
 */
export const FRAMES = `
      const { Socket } = await import('node:net');
      const NAMES = { 1: 'output', 2: 'exit', 3: 'memory', 4: 'error', 5: 'retire', 6: 'state', 7: 'refused', 8: 'gone' };
      const channels = new Map();
      const emit = Socket.prototype.emit;
      Socket.prototype.emit = function (event, chunk, ...rest) {
        const handled = emit.call(this, event, chunk, ...rest);
        if (event === 'data' && Buffer.isBuffer(chunk)) {
          // After the pool's own listener: a frame seen here is one the pool has read.
          // Headers only; a payload is counted off, never copied (a state's is hundreds of MiB).
          const c = channels.get(this) ?? { head: Buffer.alloc(0), skip: 0, name: '', frames: [] };
          channels.set(this, c);
          let b = chunk;
          while (b.length > 0) {
            if (c.skip > 0) {
              const n = Math.min(c.skip, b.length);
              c.skip -= n;
              b = b.subarray(n);
              if (c.skip === 0) c.frames.push(c.name);
              continue;
            }
            const take = 9 - c.head.length;
            c.head = Buffer.concat([c.head, b.subarray(0, take)]);
            b = b.subarray(take);
            if (c.head.length < 9) break;
            c.name = NAMES[c.head[4]] + ':' + c.head.readUInt32BE(5);
            c.skip = c.head.readUInt32BE(0);
            c.head = Buffer.alloc(0);
            if (c.skip === 0) c.frames.push(c.name);
          }
        }
        return handled;
      };
      const framesOf = (i) => [...channels.values()][i]?.frames ?? [];
      const frames = () => framesOf(0);`;

/**
 * Run `body` (an async function body) in a fresh consumer process importing the
 * built package at `entry`; return what it `out()`s (one JSON value). In scope:
 * `runCode`, `createSandbox`, `poolReruns`, `children()` (this consumer's child pids), `kill(pid)`,
 * `sleep(ms)`, `now()`, `waitFor(probe, ms)`, `until(probe)` (no deadline of its own: the test's
 * timeout bounds it), `settle(promise)` (a rejection → `{rejected: message, code}`),
 * `sampleChildren()` (`.stop()` → peak child count), `cpu(pid)` (CPU seconds, `undefined` once gone),
 * `burnedBeside(pid, ms)` (CPU seconds `pid` burned while this process spun `ms` of its own CPU:
 * a window paced by progress, not by the clock, so a runnable thread there burns about as much,
 * however loaded or fast the machine).
 * The consumer ends by `process.exit` after the body unless `naturalExit`.
 */
export async function consumer(
  body: string,
  {
    entry = DIST_INDEX,
    naturalExit = false,
    timeoutMs = 60_000,
    flags = [] as readonly string[],
  } = {},
): Promise<{ value: unknown; exitCode: number | null; signal: string | null; ms: number }> {
  const script = `import { execFileSync } from 'node:child_process';
    import { readFileSync } from 'node:fs';
    const { runCode, createSandbox, poolReruns } = await import(${JSON.stringify(entry)});
    const children = () => execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
      .split('\\n').map((l) => /^\\s*(\\d+)\\s+(\\d+)\\s+(.*)$/.exec(l))
      // Workers only: a just-forked \`ps\` still shows its parent's command line until it execs.
      .filter((m) => m && Number(m[2]) === process.pid && m[3].includes('child.js')).map((m) => Number(m[1]));
    const kill = (pid) => process.kill(pid, 'SIGKILL');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const now = () => performance.now();
    const waitFor = async (probe, ms) => {
      const end = Date.now() + ms;
      for (;;) { const v = probe(); if (v !== undefined) return v; if (Date.now() > end) throw new Error('waitFor: nothing within ' + ms + ' ms'); await sleep(20); }
    };
    const until = async (probe) => { for (;;) { const v = probe(); if (v !== undefined) return v; await sleep(20); } };
    const cpu = (pid) => {
      try {
        if (process.platform === 'linux') { const s = readFileSync('/proc/' + pid + '/stat', 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return (Number(f[11]) + Number(f[12])) / 100; }
        const t = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim();
        return t === '' ? undefined : t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
      } catch { return undefined; }
    };
    const burnedBeside = (pid, ms) => {
      // A process that ends inside the window keeps its last reading, never a free zero.
      const from = cpu(pid);
      let last = from;
      const start = process.cpuUsage();
      for (;;) { const u = process.cpuUsage(start); if (u.user + u.system >= ms * 1000) break; last = cpu(pid) ?? last; }
      return from === undefined ? 0 : last - from;
    };
    const settle = (p) => p.then((r) => r, (e) => ({ rejected: String(e && e.message), code: e && e.code }));
    const sampleChildren = () => { let max = children().length; const t = setInterval(() => { max = Math.max(max, children().length); }, 20); return { stop: () => { clearInterval(t); return Math.max(max, children().length); } }; };
    const out = (v) => process.stdout.write('\\n' + JSON.stringify({ value: v }) + '\\n');
    try { await (async () => { ${body} })(); }
    catch (e) { out({ harnessError: String(e && e.stack || e) }); }
    ${naturalExit ? '' : 'process.exit(0);'}`;
  const started = Date.now();
  const child = spawn(process.execPath, [...flags, '--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    stdout += d;
  });
  let bounded = false;
  const killer = setTimeout(() => {
    bounded = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  const [exitCode, signal] = (await once(child, 'exit')) as [number | null, string | null];
  clearTimeout(killer);
  const line = stdout.trim().split('\n').at(-1) ?? '';
  let value: unknown = bounded
    ? { harnessError: `consumer killed at its ${timeoutMs} ms harness bound`, stdout }
    : { unparsed: stdout };
  try {
    if (!bounded) value = (JSON.parse(line) as { value: unknown }).value;
  } catch {}
  return { value, exitCode, signal, ms: Date.now() - started };
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Sandbox entries by absolute `/workspace/…` path: file bytes as base64, a directory as `<path>/` → `'dir'`. */
export type FileTree = Readonly<Record<string, string>>;
/** One step of a sandbox oracle: write `files` (relative to the workspace), then `node <run…>`. */
export interface NodeStep {
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  readonly run: readonly string[];
}
export interface NodeStepOutcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly files: FileTree;
}

function readTree(root: string, dir: string, out: Record<string, string>): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      out[`/workspace${path.slice(root.length)}/`] = 'dir';
      readTree(root, path, out);
    } else out[`/workspace${path.slice(root.length)}`] = readFileSync(path).toString('base64');
  }
}

/**
 * The live oracle of a sandbox: consecutive `node <path> [args]` processes of
 * this very Node executable over one fresh temporary directory, empty env,
 * cwd = that directory; its real path reads as `/workspace` in the output.
 */
export async function nodeSequence(steps: readonly NodeStep[]): Promise<NodeStepOutcome[]> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-host-sandbox-oracle-')));
  const norm = (s: string): string => s.split(dir).join('/workspace');
  try {
    const outcomes: NodeStepOutcome[] = [];
    for (const step of steps) {
      for (const [rel, data] of Object.entries(step.files)) {
        const file = join(dir, rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data);
      }
      const r = await nodeRun(step.run, { cwd: dir, env: {}, stdin: 'ignore', timeout: 30_000 });
      const files: Record<string, string> = {};
      readTree(dir, dir, files);
      outcomes.push({ stdout: norm(r.stdout), stderr: norm(r.stderr), exitCode: r.status, files });
    }
    return outcomes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** CPU seconds of a live process; `undefined` once it is gone. */
export function cpu(pid: number): number | undefined {
  try {
    if (process.platform === 'linux') {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      return (Number(f[11]) + Number(f[12])) / 100;
    }
    const t = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    return t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  } catch {
    return undefined;
  }
}

/**
 * The most CPU any worker of this process burns while this process spins `ms` of its own CPU (a
 * window paced by progress, not by the clock: a runnable thread there burns about as much, however
 * loaded the machine), yielding to its event loop between slices. A worker that dies inside the
 * window keeps its last reading, never a free zero.
 */
export async function burnedAfter(ms: number): Promise<number> {
  const first = new Map<number, number>();
  const last = new Map<number, number>();
  for (const pid of childPids()) {
    const c = cpu(pid);
    if (c === undefined) continue;
    first.set(pid, c);
    last.set(pid, c);
  }
  const start = process.cpuUsage();
  const spent = (): number => {
    const u = process.cpuUsage(start);
    return (u.user + u.system) / 1000;
  };
  while (spent() < ms) {
    for (const slice = spent() + 10; spent() < slice; );
    await new Promise(setImmediate);
    for (const pid of first.keys()) {
      const c = cpu(pid);
      if (c !== undefined) last.set(pid, c);
    }
  }
  return Math.max(0, ...[...first].map(([pid, c]) => (last.get(pid) ?? c) - c));
}

const FRAME_NAMES = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [v, k]));
/** `child_process.spawn` creates the stdio pipes in this (untyped) method before it returns. */
const proto = ChildProcess.prototype as ChildProcess & {
  spawn: (this: ChildProcess, ...args: unknown[]) => unknown;
};
export interface Spawned {
  readonly child: ChildProcess;
  /**
   * Its channel's frames as `kind:call`, in order, each once the pool's own listener ran on it
   * (frames the pool drops after a call ended included).
   */
  readonly frames: string[];
  /** Resolves at its 'close', after the pool's own handler (where it judges the loss and reruns). */
  readonly closed: Promise<void>;
}
let spawned: Spawned[] | undefined;
const waiters = new Set<() => void>();
const wake = (): void => {
  for (const w of [...waiters]) w();
};
/**
 * Every worker this process spawns from the first call on (the hook stays for the test file's
 * process): what its pool read of each, and its close.
 */
export function workers(): readonly Spawned[] {
  if (spawned !== undefined) return spawned;
  const list: Spawned[] = [];
  spawned = list;
  const real = proto.spawn;
  proto.spawn = function (this: ChildProcess, ...args: unknown[]) {
    const r = real.apply(this, args);
    const frames: string[] = [];
    const closed = new Promise<void>((resolve) =>
      this.on('close', () => {
        resolve();
        wake();
      }),
    );
    list.push({ child: this, frames, closed });
    // The pool attaches its reader once spawn returns, in this tick: this one comes after it.
    // Headers only; a payload is counted off, never copied (a state's is hundreds of MiB).
    queueMicrotask(() => {
      let head = Buffer.alloc(0);
      let skip = 0;
      let name = '';
      this.stdio[FRAME_CHANNEL_FD]?.on('data', (chunk: Buffer) => {
        let b = chunk;
        while (b.length > 0) {
          if (skip > 0) {
            const n = Math.min(skip, b.length);
            skip -= n;
            b = b.subarray(n);
            if (skip === 0) frames.push(name);
            continue;
          }
          const take = 9 - head.length;
          head = Buffer.concat([head, b.subarray(0, take)]);
          b = b.subarray(take);
          if (head.length < 9) break;
          name = `${FRAME_NAMES[head[4] as number]}:${head.readUInt32BE(5)}`;
          skip = head.readUInt32BE(0);
          head = Buffer.alloc(0);
          if (skip === 0) frames.push(name);
        }
        wake();
      });
    });
    return r;
  };
  return list;
}
/** Resolves once `probe` holds over `workers()`, re-tested at each frame and close: no deadline. */
export function untilWorkers(probe: (ws: readonly Spawned[]) => boolean): Promise<void> {
  const ws = workers();
  return new Promise((resolve) => {
    const check = (): void => {
      if (!probe(ws)) return;
      waiters.delete(check);
      resolve();
    };
    waiters.add(check);
    check();
  });
}
/** The worker of the next `kind` frame read from now on, by any worker. */
export async function nextFrame(kind: keyof typeof KIND): Promise<Spawned> {
  const from = new Map(workers().map((w) => [w, w.frames.length]));
  let hit: Spawned | undefined;
  await untilWorkers((ws) => {
    hit = ws.find((w) => w.frames.slice(from.get(w) ?? 0).some((f) => f.startsWith(`${kind}:`)));
    return hit !== undefined;
  });
  return hit as Spawned;
}

/** Kill whichever worker is computing, `times` times (each kill loses the run's worker). */
export async function killRunning(times: number): Promise<void> {
  let before = new Map(childPids().map((p) => [p, cpu(p) ?? 0]));
  for (let killed = 0; killed < times; ) {
    await new Promise((r) => setTimeout(r, 50));
    const now = new Map(childPids().map((p) => [p, cpu(p) ?? 0]));
    for (const [pid, c] of now) {
      if (c - (before.get(pid) ?? c) > 0.02 && killed < times) {
        process.kill(pid, 'SIGKILL');
        killed++;
      }
    }
    before = now;
  }
}

/**
 * Source of `onRequests(handle)` for a stand-in worker (a test package's `dist/child.js`):
 * `handle(request)` per request of the pool's stdin wire (`RequestReader`: the raw bytes a `bytes`
 * line declares, skipped here, then the request's line) — once the request is whole.
 */
export const FAKE_WORKER_REQUESTS = `const onRequests = (handle) => {
  let line = [];
  let skip = 0;
  let req;
  process.stdin.on('data', (d) => {
    for (let from = 0; from < d.length; ) {
      if (skip > 0) {
        const n = Math.min(skip, d.length - from);
        skip -= n;
        from += n;
        continue;
      }
      const nl = d.indexOf(10, from);
      if (nl < 0) { line.push(d.subarray(from)); return; }
      line.push(d.subarray(from, nl));
      from = nl + 1;
      req = JSON.parse(Buffer.concat(line).toString('utf8'));
      line = [];
      if (req.type === 'bytes') skip = req.bytes;
      else handle(req);
    }
  });
};`;

type End = Pick<ExecResult, 'exitCode' | 'termination' | 'truncated' | 'stateRefused'>;
/**
 * How an isolate run ended, for a failure message: a killed run keeps only the output that had reached
 * the host, so a timeout reads as missing lines unless its end is shown (#602).
 */
export const ended = (r: End): string =>
  [
    r.termination === undefined ? `exit ${r.exitCode}` : `termination ${r.termination}`,
    ...(r.truncated === true ? ['output truncated'] : []),
    ...(r.stateRefused === undefined ? [] : [`state refused ${r.stateRefused}`]),
  ].join(', ');

/** The run's stdout as JSON; stdout that is not names how the run ended. */
export function stdoutJson<T>(r: End & Pick<ExecResult, 'stdout'>): T {
  try {
    return JSON.parse(r.stdout) as T;
  } catch (error) {
    throw new Error(`stdout is not JSON (${ended(r)}): ${(error as Error).message}`);
  }
}
