/**
 * The exit differential (PR #486 review round 2): where an action sits × what it does,
 * observed as stdout (an `'exit'` count line per emission included), the first error
 * line of stderr and the exit code. One generated program per cell; the same program
 * is `node -e` (`runCode`) and `node <file>` (a sandbox's `exec`).
 */

const PRELUDE =
  "const stream = require('stream'); let __n = 0; process.on('exit', (c) => console.log('exit#' + ++__n, c));";

/** Where the action runs. */
export const PLACES: Readonly<Record<string, (act: string) => string>> = {
  natural: (act) => `process.on('exit', () => { ${act} });`,
  explicit: (act) => `process.on('exit', () => { ${act} }); process.exit(0);`,
  fatal: (act) =>
    `process.on('exit', () => { ${act} }); setTimeout(() => { throw new Error('boom') }, 1);`,
  beforeExit: (act) => `process.once('beforeExit', () => { ${act} });`,
  flagged: (act) => `process._exiting = true; ${act}`,
};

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
    "require('fs').writeFile(require('os').tmpdir() + '/xd-' + process.pid, 'x', () => { console.log('fs'); process.exitCode = 7 })",
  ],
  reject: ['', "Promise.reject(new Error('rj'))"],
  exitCode: ['', 'process.exitCode = 9'],
  exit: ['', 'process.exit(8)'],
  clearFlag: ['', 'process._exiting = false; process.exitCode = (process.exitCode ?? 0) + 1'],
};

/** Every cell: `{ id, code }`, id `<place>/<action>`. */
export interface Cell {
  readonly id: string;
  readonly code: string;
}

export interface Observed {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}

export function cells(): Cell[] {
  const out: Cell[] = [];
  for (const [place, at] of Object.entries(PLACES))
    for (const [action, [setup, act]] of Object.entries(ACTIONS))
      out.push({ id: `${place}/${action}`, code: `${PRELUDE} ${setup} ${at(act)}` });
  return out;
}

/** What a cell observes: stdout, the first `…Error…` line of stderr (or ''), the exit code. */
export function observe({ stdout, stderr, exitCode }: Observed): Observed {
  const line =
    stderr.split('\n').find((l) => /^[\w$.]*Error\b/.test(l)) ?? (stderr === '' ? '' : '?');
  return { stdout, stderr: line, exitCode };
}
