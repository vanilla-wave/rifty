/**
 * The exit differential (PR #486 review rounds 2–3): where an action sits × what it does,
 * observed as stdout (an `'exit'` count line per emission included), the first error
 * line of stderr, the exit code and — `node <file>` lane — the files the run leaves
 * (name → contents). One generated program per cell; the same program is `node -e`
 * (`runCode`) and `node <file>` (a sandbox's `exec`), each in a fresh directory.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PRELUDE =
  "const stream = require('stream'); const fs = require('fs'); let __n = 0; process.on('exit', (c) => console.log('exit#' + ++__n, c));";
const READ_ONLY =
  "Object.defineProperty(process, '_exiting', { value: false, writable: false, configurable: true });";

/** Where the action runs. */
export const PLACES: Readonly<Record<string, (act: string) => string>> = {
  natural: (act) => `process.on('exit', () => { ${act} });`,
  explicit: (act) => `process.on('exit', () => { ${act} }); process.exit(0);`,
  fatal: (act) =>
    `process.on('exit', () => { ${act} }); setTimeout(() => { throw new Error('boom') }, 1);`,
  beforeExit: (act) => `process.once('beforeExit', () => { ${act} });`,
  flagged: (act) => `process._exiting = true; ${act}`,
  // `_exiting` replaced before the exit (round 3): Node's natural exit writes its field,
  // `exit()` and `nextTick` the property.
  deleted: (act) => `delete process._exiting; process.on('exit', () => { ${act} });`,
  readOnly: (act) => `${READ_ONLY} process.on('exit', () => { ${act} });`,
  readOnlyExit: (act) => `${READ_ONLY} process.on('exit', () => { ${act} }); process.exit(3);`,
  getter: (act) =>
    `Object.defineProperty(process, '_exiting', { get() { return false }, configurable: true }); process.on('exit', () => { ${act} });`,
  setter: (act) =>
    `{ let v = false; Object.defineProperty(process, '_exiting', { get() { return v }, set(x) { console.log('set', x); v = x }, configurable: true }) } process.on('exit', () => { ${act} });`,
  deletedInListener: (act) => `process.on('exit', () => { delete process._exiting; ${act} });`,
  readOnlyInListener: (act) => `process.on('exit', () => { ${READ_ONLY} ${act} });`,
};

const FILE = "fs.writeFileSync('f', '');";

/** What it does: top-level setup, then the action. */
export const ACTIONS: Readonly<Record<string, readonly [setup: string, act: string]>> = {
  write: ['const log = new stream.PassThrough(); log.pipe(process.stdout);', "log.write('W\\n')"],
  end: ['const log = new stream.PassThrough(); log.pipe(process.stdout);', "log.end('E\\n')"],
  push: [
    "const r = new stream.Readable({ read() {} }); r.on('data', (d) => console.log('d', String(d)));",
    "r.push('P')",
  ],
  pipe: [
    "const r = new stream.Readable({ read() {} }); const w = new stream.Writable({ write(c, e, cb) { console.log('w', String(c)); cb() } });",
    "r.pipe(w); r.push('Q')",
  ],
  iterate: [
    '',
    "(async () => { for await (const c of stream.Readable.from(['a'])) { console.log('it', c); process.exitCode = 6 } })()",
  ],
  fromData: [
    '',
    "stream.Readable.from(['a']).on('data', (d) => { console.log('fd', d); process.exitCode = 4 })",
  ],
  tick: ['', "process.nextTick(() => { console.log('tick'); process.exitCode = 5 })"],
  microtask: ['', "queueMicrotask(() => { console.log('mt'); process.exitCode = 3 })"],
  immediate: ['', "setImmediate(() => { console.log('imm'); process.exitCode = 2 })"],
  fsCallback: [
    '',
    "fs.writeFile(require('os').tmpdir() + '/xd-' + process.pid, 'x', () => { console.log('fs'); process.exitCode = 7 })",
  ],
  // Files the run leaves (round 3): an fs call made at exit, directly or from queued work.
  fsDirect: [FILE, "fs.writeFile('f', 'x', () => console.log('cb'))"],
  fsQueued: [FILE, "queueMicrotask(() => fs.writeFile('f', 'x', () => console.log('cb')))"],
  fsAwait: [
    FILE,
    "(async () => { await null; fs.writeFile('f', 'x', () => console.log('cb')) })()",
  ],
  fsPromises: [FILE, "queueMicrotask(() => fs.promises.writeFile('f', 'x'))"],
  fsAppend: [FILE, "queueMicrotask(() => fs.appendFile('f', 'x', () => console.log('cb')))"],
  reject: ['', "Promise.reject(new Error('rj'))"],
  exitCode: ['', 'process.exitCode = 9'],
  exit: ['', 'process.exit(8)'],
  clearFlag: ['', 'process._exiting = false; process.exitCode = (process.exitCode ?? 0) + 1'],
  // Round 4: `exitCode` changed in the listener, then by a microtask it queued — after a fatal
  // Node's status is the listener's (`undefined` → 1), the microtask's never.
  codeClearThenSet: [
    '',
    'process.exitCode = undefined; queueMicrotask(() => { process.exitCode = 0 })',
  ],
  codeSetThenSet: ['', 'process.exitCode = 4; queueMicrotask(() => { process.exitCode = 8 })'],
};

/**
 * Round 4: an intrinsic a guest replaces around the action and restores right after
 * (Node's own paths read primordials). The replacement throws: any call rifty makes to it
 * while the action runs shows. Crossed with `SWAP_ACTIONS` only, at top level and in a
 * natural exit's `'exit'` listener.
 */
export const SWAPPED: Readonly<Record<string, string>> = {
  ReflectGet: 'Reflect, "get"',
  ReflectApply: 'Reflect, "apply"',
  Boolean: 'globalThis, "Boolean"',
  ObjectDefineProperty: 'Object, "defineProperty"',
  MapGet: 'Map.prototype, "get"',
  MapSet: 'Map.prototype, "set"',
  WeakMapGet: 'WeakMap.prototype, "get"',
  WeakMapSet: 'WeakMap.prototype, "set"',
  FunctionCall: 'Function.prototype, "call"',
  FunctionApply: 'Function.prototype, "apply"',
  FunctionBind: 'Function.prototype, "bind"',
};
export const SWAP_ACTIONS: readonly string[] = ['tick', 'microtask', 'exit'];

/** `act` with `[object, key]` replaced by a throwing function while it runs. */
function swapped(target: string, act: string): string {
  return `{ const __dp = Object.defineProperty, __gd = Object.getOwnPropertyDescriptor; const [__o, __k] = [${target}]; const __d = __gd(__o, __k); __dp(__o, __k, { value() { throw new Error('swapped ' + __k) }, writable: true, configurable: true }); try { ${act} } finally { __dp(__o, __k, __d) } }`;
}

/** Every cell: `{ id, code }`, id `<place>/<action>`. */
export interface Cell {
  readonly id: string;
  readonly code: string;
}

export type Lane = 'e' | 'file';

export interface Observed {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  /** `file` lane: the files besides `p.js`, name → contents. */
  readonly files?: Readonly<Record<string, string>>;
}

export type Outcome = Observed | { readonly termination: string | undefined };

/**
 * Not compared: `exit()` in a listener whose `_exiting` always reads false re-enters
 * `exit()` until a `RangeError`, in Node too; the line count is the stack's depth.
 */
const RECURSIVE: ReadonlySet<string> = new Set(['getter/exit', 'deletedInListener/exit']);

export function cells(): Cell[] {
  const out: Cell[] = [];
  for (const [place, at] of Object.entries(PLACES))
    for (const [action, [setup, act]] of Object.entries(ACTIONS)) {
      const id = `${place}/${action}`;
      if (!RECURSIVE.has(id)) out.push({ id, code: `${PRELUDE} ${setup} ${at(act)}` });
    }
  for (const [name, target] of Object.entries(SWAPPED))
    for (const action of SWAP_ACTIONS) {
      const [setup, act] = ACTIONS[action] ?? ['', ''];
      const inner = swapped(target, act);
      out.push({ id: `swapTop:${name}/${action}`, code: `${PRELUDE} ${setup} ${inner}` });
      out.push({
        id: `swapInListener:${name}/${action}`,
        code: `${PRELUDE} ${setup} ${PLACES.natural?.(inner) ?? ''}`,
      });
    }
  return out;
}

/** The sinks one cell observes; a blocker is any sink where `main` is Node's and head is not. */
export const SINKS = ['stdout', 'stderr', 'exitCode', 'files', 'termination'] as const;

/** What a cell observes: stdout, the first `…Error…` line of stderr (or ''), the exit code. */
export function observe(
  r: { stdout: string; stderr: string; exitCode: number | null },
  files?: Readonly<Record<string, string>>,
): Observed {
  const line =
    r.stderr.split('\n').find((l) => /^[\w$.]*Error\b/.test(l)) ?? (r.stderr === '' ? '' : '?');
  return { stdout: r.stdout, stderr: line, exitCode: r.exitCode, ...(files ? { files } : {}) };
}

/** Live Node, in a fresh directory: `-e <code>` or `node p.js`. */
export function runNode(code: string, lane: Lane): Observed {
  const dir = mkdtempSync(join(tmpdir(), 'exit-diff-'));
  try {
    if (lane === 'file') writeFileSync(join(dir, 'p.js'), code);
    const argv = lane === 'e' ? ['-e', code] : ['p.js'];
    const r = spawnSync(process.execPath, argv, { cwd: dir, encoding: 'utf8', timeout: 10_000 });
    const files: Record<string, string> = {};
    if (lane === 'file')
      for (const name of readdirSync(dir).sort())
        if (name !== 'p.js') files[name] = readFileSync(join(dir, name), 'utf8');
    return observe(
      { stdout: r.stdout, stderr: r.stderr, exitCode: r.status },
      lane === 'file' ? files : undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface Api {
  runCode(
    code: string,
    options: { timeoutMs: number },
  ): Promise<{ stdout: string; stderr: string; exitCode: number | null; termination?: string }>;
  createSandbox(): Promise<{
    writeFile(path: string, data: string): Promise<void>;
    exec(
      path: string,
      options: { timeoutMs: number },
    ): Promise<{ stdout: string; stderr: string; exitCode: number | null; termination?: string }>;
    list(): Promise<readonly { name: string; type: string }[]>;
    readFile(path: string): Promise<Uint8Array>;
    destroy(): Promise<void>;
  }>;
}

/** One `@riftydev/isolate-host` build: `runCode`, or a sandbox's `exec` and its files after. */
export async function runRifty(api: Api, code: string, lane: Lane): Promise<Outcome> {
  if (lane === 'e') {
    const r = await api.runCode(code, { timeoutMs: 5000 });
    return r.exitCode === null ? { termination: r.termination } : observe(r);
  }
  const sb = await api.createSandbox();
  try {
    await sb.writeFile('p.js', code);
    const r = await sb.exec('p.js', { timeoutMs: 5000 });
    if (r.exitCode === null) return { termination: r.termination };
    const files: Record<string, string> = {};
    for (const e of [...(await sb.list())].sort((a, b) => (a.name < b.name ? -1 : 1)))
      if (e.type === 'file' && e.name !== 'p.js')
        files[e.name] = new TextDecoder().decode(await sb.readFile(e.name));
    return observe(r, files);
  } finally {
    await sb.destroy();
  }
}
