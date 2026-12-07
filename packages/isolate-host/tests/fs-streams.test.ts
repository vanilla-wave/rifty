/**
 * The isolate guest's fs streams are Node v24.16.0's `lib/internal/fs/streams.js` (unit 9-i,
 * PR #516): each program by live `node <file>` in a
 * directory of its own and by a sandbox `exec` of the same file, row by row (`<row> => <value>`). A row that
 * is not Node's is named here with its value and owner; a named row that turns equal is red.
 *
 * `lifecycle.cjs`: every operation over every state of both classes, 4085 cells. No clock decides one (its
 * header), so one Node run is the oracle: two ordinary runs and two with one pool thread kept busy gave the
 * same cells (2026-12-01); a pool write late moved `pipelineFile`'s (#653), rows below. What an agent must
 * not ship — a success Node does not report, a success before its bytes are in the file, a hang Node does
 * not have — is searched for over every cell, whatever owner it has: none but the six hangs `TICKS` names.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { closureFiles } from './closure-files.ts';
import lifecycleTicks from './fs-stream-lifecycle-ticks.json' with { type: 'json' };
import openFile from './fs-stream-open-file.json' with { type: 'json' };
import { smallArtifact } from './small-template.ts';
import { nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const RIFTY_TICKS = join(here, 'fixtures/rifty-ticks.cjs');
const SLOW_WRITE = join(here, 'fixtures/fs-streams/slow-write.cjs');
const fixture = (id: string): string =>
  readFileSync(join(here, `fixtures/fs-streams/${id}.cjs`), 'utf8');
/** Turns of the guest's loop that `drained` waits, beside Node's 'beforeExit' (twice what any row needs). */
const TURNS = '50';
/** Several at once only where that starves no other file of the job. */
const test = availableParallelism() >= 16 ? it.concurrent : it;

// Owners.
const TICK = 'runtime-js/next-tick-order-as-node';
const CEILING = 'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)';
const STDIN = 'runtime-js/process-stdin-no-input-never-ends';
const STDIO_CLOSE = 'runtime-js/fs-close-of-a-standard-descriptor';
const OPEN_FILE = 'runtime-js/fs-fd-keeps-the-opened-file';
const WRITEV = 'runtime-js/fs-writev-fsync (unit 5)';
const FILE_HANDLE = 'runtime-js/fs-promises-filehandle';
const BUFFER_PATH = 'runtime-js/isolate-fs-buffer-path-throws';
const SYNC_FLAGS = 'ADR-0153: O_SYNC is a loud gap';
const FLAGS = 'runtime-js/fs-js-layer-from-node-sources (open flags)';

interface Outcome {
  readonly exit: string;
  readonly stdout: string;
  readonly stderr: string;
}
function inNode(
  text: string,
  args: readonly string[] = [],
  { preload = [] as readonly string[], env = {} as Readonly<Record<string, string>> } = {},
): Promise<Outcome> {
  const dir = mkdtempSync(join(tmpdir(), 'fs-streams-'));
  writeFileSync(join(dir, 'main.cjs'), text);
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [...preload.flatMap((file) => ['--require', file]), 'main.cjs', ...args],
      { cwd: dir, env: { PATH: '/usr/bin:/bin', ...env }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const)
      child[name].setEncoding('utf8').on('data', (d: string) => {
        out[name] += d;
      });
    const bound = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('close', (code, signal) => {
      clearTimeout(bound);
      rmSync(dir, { recursive: true, force: true });
      done({ exit: String(code ?? signal), ...out });
    });
  });
}
async function inIsolate(text: string, args: readonly string[] = []): Promise<Outcome> {
  const sb = await createSandbox();
  try {
    await sb.writeFile('/workspace/main.cjs', text);
    const r = await sb.exec('main.cjs', { args: [...args], timeoutMs: 60_000 });
    return { exit: String(r.termination ?? r.exitCode), stdout: r.stdout, stderr: r.stderr };
  } finally {
    await sb.destroy();
  }
}
const rowsOf = (stdout: string): ReadonlyMap<string, string> =>
  new Map(
    stdout.split('\n').flatMap((line): [string, string][] => {
      const at = line.indexOf(' => ');
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 4)]];
    }),
  );
interface Pin {
  readonly owner: string;
  readonly node: string;
  readonly here: string;
}
interface Item {
  readonly text: string;
  /** Arguments on both sides; the guest's `turns` follows them. */
  readonly args?: readonly string[];
  readonly turns?: boolean;
  readonly rows: number;
}
/** Both columns, whole: same rows in the same order, exit 0, no stderr, and no output outside the rows but Node's. */
async function columns(item: Item) {
  const args = item.args ?? [];
  const node = await inNode(item.text, args);
  const guest = await inIsolate(item.text, item.turns === true ? [...args, TURNS] : args);
  const [n, h] = [rowsOf(node.stdout), rowsOf(guest.stdout)];
  expect({ exit: node.exit, stderr: node.stderr, rows: n.size }).toEqual({
    exit: '0',
    stderr: '',
    rows: item.rows,
  });
  expect({ exit: guest.exit, stderr: guest.stderr, rows: [...h.keys()] }).toEqual({
    exit: '0',
    stderr: '',
    rows: [...n.keys()],
  });
  const aside = (o: Outcome) => o.stdout.split('\n').filter((l) => !l.includes(' => '));
  expect(aside(guest)).toEqual(aside(node));
  return { n, h };
}
const differing = (n: ReadonlyMap<string, string>, h: ReadonlyMap<string, string>) =>
  [...n].flatMap(([row, node]) => {
    const value = h.get(row) as string;
    return value === node ? [] : [{ row, node, here: value }];
  });
/** Every differing row is named, with both values; every named row differs. */
async function check(item: Item, pins: Readonly<Record<string, Pin>> = {}): Promise<void> {
  const { n, h } = await columns(item);
  expect(
    Object.fromEntries(differing(n, h).map(({ row, node, here: v }) => [row, [node, v]])),
  ).toEqual(Object.fromEntries(Object.entries(pins).map(([row, p]) => [row, [p.node, p.here]])));
}

const LIFECYCLE = fixture('lifecycle');
/** A failure reported: to the callback, by rejection or throw, inside an iteration, or not at all. */
const failed = (outcome: string): boolean =>
  /^(?:cb |rejects |threw |throws |does not settle)|^\S+ "[^"]*" threw |^"[^"]*" threw /.test(
    outcome,
  );
const hang = (outcome: string): boolean => outcome.startsWith('does not settle');
/** What no owner may ship. */
const forbidden = (node: string, guest: string): string[] => [
  ...(hang(guest) && !hang(node) ? ['HANG'] : []),
  ...(!failed(guest) && failed(node) ? ['FALSE SUCCESS'] : []),
  ...(guest.includes('NOT IN THE FILE') ? ['SUCCESS BEFORE EFFECT'] : []),
];
/** Cells where live Node with rifty's tick order gives the guest's value, not Node's; the tokens of each. */
const TICKS = lifecycleTicks as Readonly<Record<string, readonly string[]>>;

describe('lifecycle: every operation over every state', async () => {
  const shape = JSON.parse((await inNode(LIFECYCLE, ['list'])).stdout) as Record<
    string,
    readonly [readonly string[], readonly string[]]
  >;
  it('has its cells', () => {
    expect(
      Object.entries(shape).map(([k, [states, ops]]) => [k, states.length, ops.length]),
    ).toEqual([
      ['fs.WriteStream', 43, 48],
      ['fs.ReadStream', 43, 47],
    ]);
    const cells = Object.entries(shape).flatMap(([k, [states, ops]]) =>
      ops.flatMap((op) => states.map((state) => `${k} ${op} ${state}`)),
    );
    expect(Object.keys(TICKS).filter((cell) => !cells.includes(cell))).toEqual([]);
  });
  it('the forbidden cells it ships are six hangs of the tick order', () => {
    expect(Object.values(TICKS).flat().sort()).toEqual(Array(6).fill('HANG'));
  });
  for (const [object, [states, ops]] of Object.entries(shape))
    for (const op of ops)
      test(`${object} ${op}`, { timeout: 120_000 }, async () => {
        const item = { text: LIFECYCLE, args: [object, op], turns: true, rows: states.length };
        const { n, h } = await columns(item);
        const ceiling = /^(?:writable|readable)ToWeb$/.test(op);
        const diff = differing(n, h);
        const listed = Object.keys(TICKS).filter((cell) => cell.startsWith(`${object} ${op} `));
        // Each listed cell is live Node's under rifty's ticks; no other cell differs.
        let ticks: ReadonlyMap<string, string> = new Map();
        if (listed.length > 0) {
          const run = await inNode(LIFECYCLE, [object, op], { preload: [RIFTY_TICKS] });
          // Within the oracle's domain (a refusal ends with 99 and says so).
          expect([run.exit, run.stderr], `${object} ${op}: rifty's ticks`).toEqual(['0', '']);
          ticks = rowsOf(run.stdout);
        }
        for (const { row, node, here: guest } of diff) {
          const cell = `${object} ${op} ${row}`;
          // Each message carries live Node's value: a red is classifiable from the log alone.
          const named = `${cell}: Node ${JSON.stringify(node)}`;
          if (ceiling) {
            expect(guest, `${named}; ${CEILING}`).toMatch(
              /^threw NotImplementedError isolate-host\.(?:\w+Stream|\w+QueuingStrategy) /,
            );
            expect(forbidden(node, guest), named).toEqual([]);
            continue;
          }
          expect({ [cell]: guest, node, owner: TICK }).toEqual({
            [cell]: ticks.get(row),
            node,
            owner: TICK,
          });
          expect(forbidden(node, guest), named).toEqual(TICKS[cell]);
        }
        if (ceiling) expect(diff.map((d) => d.row)).toEqual(states);
        else expect(diff.map((d) => `${object} ${op} ${d.row}`).sort()).toEqual(listed.sort());
      });
  // A pool write finished late (`fixtures/fs-streams/slow-write.cjs`) moved live Node's
  // `pipelineFile closeFail` copy to `abcd` (issue #653; at 3, 30 and 100 ms the only cell of the
  // matrix that moved): what the cell says must be what every such Node run says.
  for (const ms of ['3', '30', '100'])
    test(`fs.ReadStream pipelineFile: Node with each pool write ${ms} ms late gives the guest's cells`, async () => {
      const args = ['fs.ReadStream', 'pipelineFile'];
      const node = await inNode(LIFECYCLE, args, {
        preload: [SLOW_WRITE],
        env: { SLOW_WRITE_MS: ms },
      });
      const guest = await inIsolate(LIFECYCLE, [...args, TURNS]);
      expect([node.exit, node.stderr, guest.exit, guest.stderr]).toEqual(['0', '', '0', '']);
      const [n, h] = [rowsOf(node.stdout), rowsOf(guest.stdout)];
      expect(n.get('closeFail')).toMatch(/^rejects EFAIL copy a prefix of the source /);
      expect(Object.fromEntries(h)).toEqual(Object.fromEntries(n));
    });
});

const REPLACED_BATCH =
  'open ready 1(null) 11 2(null) 11 3(null) 11 4(null) 11 5(null) 11 finish close bytes=11 pos=undefined "onetwÃ³3455"';
describe('the classes', () => {
  it('names, text, descriptors, call shapes, option errors', { timeout: 120_000 }, () =>
    check(
      { text: fixture('classes'), rows: 96 },
      {
        'Buffer path': { owner: BUFFER_PATH, node: 'hello', here: 'undefined' },
        FileHandle: { owner: FILE_HANDLE, node: 'function', here: 'undefined' },
      },
    ),
  );

  it('batches and flush: bytes, positions, callbacks, failures', { timeout: 120_000 }, () =>
    check(
      { text: fixture('batches'), turns: true, rows: 41 },
      {
        // The streams' own `writev` and `fsync` are private: unit 5 adds the public ones and deletes them.
        'public fs.writev, writevSync, fsync, fsyncSync, fdatasync': {
          owner: WRITEV,
          node: 'function,function,function,function,function',
          here: 'undefined,undefined,undefined,undefined,undefined',
        },
        // The private `writev` writes by the program's own `fs.write`.
        'fs.write, fs.open, fs.close replaced, a batch': {
          owner: WRITEV,
          node: `open,close ${REPLACED_BATCH}`,
          here: `open,write,close ${REPLACED_BATCH}`,
        },
      },
    ),
  );

  it('every open flag: Node’s, or loud', { timeout: 120_000 }, async () => {
    const { n, h } = await columns({ text: fixture('flags'), turns: true, rows: 168 });
    const owners = differing(n, h).map(({ row, here: value }) => {
      const [, flags, target] = row.split(' ') as [string, string, string];
      const nodeValue = n.get(row) as string;
      if (/^"(?:rs|rs\+|as|as\+)"$/.test(flags)) {
        expect(value, row).toMatch(/^error NotImplementedError fs\.openSync\.O_SYNC,close; /);
        return SYNC_FLAGS;
      }
      // Both fail; the wording of a bad flag is `lib/fs.js`'s, of O_CREAT on a directory the kernel's.
      if (flags === '64') {
        expect([target, value], row).toEqual([
          'directory',
          expect.stringMatching(
            /^open,ready,error (?:EISDIR\/read|EBADF\/write),close; directory$/,
          ),
        ]);
        return FLAGS;
      }
      expect(['"zz"', '""', '-1', '1.5', '{}'], row).toContain(flags);
      expect(nodeValue, `${row}: Node fails too`).toMatch(/error (?:ERR_|E)/);
      expect(value, row).toMatch(/^error EINVAL\/open,close; /);
      return FLAGS;
    });
    // A file is as Node leaves it, but where Node's O_SYNC open wrote.
    for (const { row, node, here: value } of differing(n, h))
      if (!/ "\w+s?\+?" /.test(row)) expect(value.split('; ')[1], row).toBe(node.split('; ')[1]);
    expect([owners.filter((o) => o === SYNC_FLAGS).length, owners.length]).toEqual([24, 56]);
  });
});

/** A change after which the path holds no file, and one after which it holds another. */
const GONE = ['unlink', 'renameAway', 'rmDir', 'renameDir'];
const REPLACED = [
  'unlinkRecreate',
  'renameAwayRecreate',
  'renameOver',
  'renameDirRecreate',
  'unlinkDirectory',
];
const CP = ['cpOver', 'cpOverTimes', 'cpOverPromise'];
/** A differing row is loud, by its change's gap. */
function loud(row: string, value: string): string {
  const change = row.slice(row.lastIndexOf(' ') + 1);
  expect([...GONE, ...REPLACED, ...CP], `${row}: ${OPEN_FILE}`).toContain(change);
  // No file there, another file, or one a `cp` replaced: the descriptor lost its file (`fs-fd.ts`).
  const gap = 'ENOENT';
  expect(value, row).toMatch(new RegExp(`(?:error|threw) ${gap};`));
  return change;
}
describe('a descriptor whose file is changed under it', () => {
  const text = fixture('open-file');
  it('in place: Node’s; no file there, or another: ENOENT', { timeout: 120_000 }, async () => {
    // TODO(backlog: runtime-js/fs-fd-keeps-the-opened-file)
    const { n, h } = await columns({ text, turns: true, rows: 272 });
    const diff = differing(n, h);
    // Whole: what was read or landed before the change, and the directory after.
    expect(Object.fromEntries(diff.map(({ row, here: value }) => [row, value]))).toEqual(openFile);
    expect([...new Set(diff.map(({ row, here: v }) => loud(row, v)))].sort()).toEqual(
      [...GONE, ...REPLACED].sort(),
    );
    for (const { row, node, here: value } of diff) {
      const [got = ''] = value.split(/ ?(?:error|threw) /);
      if (row.startsWith('read stream')) expect(node.startsWith(got), row).toBe(true);
      // The other file is untouched, as in Node (the whole directory: the pin).
      const other = row.endsWith('unlinkDirectory') ? ' f/' : ' f=bbbb';
      if (REPLACED.some((change) => row.endsWith(` ${change}`)))
        expect([value, node], row).toEqual([
          expect.stringContaining(other),
          expect.stringContaining(other),
        ]);
    }
  });
  it('a file of a template layer: as one of the sandbox’s own', { timeout: 120_000 }, async () => {
    const rows = JSON.parse((await inNode(text, ['list'])).stdout) as string[];
    expect(rows).toHaveLength(320);
    const files = Object.fromEntries(
      rows.map((row) => [`t/${row.replaceAll(' ', '-')}/d/f`, 'AAAAAAAA']),
    );
    const args = [TURNS, '', '/node_modules/t/'];
    const run = async (template?: Uint8Array): Promise<Outcome> => {
      const sb = await createSandbox(template === undefined ? {} : { template });
      try {
        await sb.writeFile('/workspace/main.cjs', text);
        // The same files as the sandbox's own.
        const own = `const fs = require('node:fs'); for (const f of ${JSON.stringify(Object.keys(files))}) { fs.mkdirSync('/node_modules/' + f.slice(0, -2), { recursive: true }); fs.writeFileSync('/node_modules/' + f, 'AAAAAAAA'); }`;
        await sb.writeFile('/workspace/own.cjs', template === undefined ? own : '');
        await sb.exec('own.cjs');
        const r = await sb.exec('main.cjs', { args, timeoutMs: 60_000 });
        return { exit: String(r.termination ?? r.exitCode), stdout: r.stdout, stderr: r.stderr };
      } finally {
        await sb.destroy();
      }
    };
    const flat = await run();
    expect([flat.exit, rowsOf(flat.stdout).size]).toEqual(['0', 320]);
    expect(await run(smallArtifact(files, 'open-file'))).toEqual(flat);
  });
  it('cp over it, which replaces the file: Node’s, or ENOENT', { timeout: 120_000 }, async () => {
    const item = { text, args: ['0', CP.join()], rows: 48 };
    const node = rowsOf((await inNode(text, item.args)).stdout);
    const guest = rowsOf((await inIsolate(text, [TURNS, CP.join()])).stdout);
    expect([...guest.keys()]).toEqual([...node.keys()]);
    expect(node.size).toBe(item.rows);
    for (const { row, node: value, here: h } of differing(node, guest)) {
      loud(row, h);
      const f = (v: string) => / f=\S*/.exec(v)?.[0];
      expect(f(h), row).toBe(f(value));
    }
  });
});
describe('what the streams reach of the shared fs', () => {
  // `fs-fd.ts` since PR #520: nothing here is this unit's.
  it('writes by descriptor', { timeout: 60_000 }, () =>
    check({ text: fixture('shared-fs'), turns: true, rows: 9 }),
  );
});

describe('a stream over a standard descriptor', async () => {
  const text = fixture('fds');
  const cases = JSON.parse((await inNode(text, ['list'])).stdout) as string[];
  const PINS: Readonly<
    Record<string, { readonly owner: string; readonly here: Partial<Outcome> }>
  > = {
    stdin: {
      owner: STDIN,
      here: { stderr: 'error NotImplementedError/isolate-host.fs.read-stdin\nclose \n' },
    },
    'stdin, fs.read replaced': {
      owner: STDIN,
      here: { stderr: 'error NotImplementedError/isolate-host.fs.read-stdin\nclose \n' },
    },
    'stdin, the program’s fs as options.fs': {
      owner: STDIN,
      here: { stderr: 'error NotImplementedError/isolate-host.fs.read-stdin\nclose \n' },
    },
    'fs.read of fd 0': {
      owner: STDIN,
      here: { stderr: 'cb NotImplementedError/isolate-host.fs.read-stdin \n' },
    },
    'fs.read of fd 0, a trailing argument': {
      owner: STDIN,
      here: { stderr: 'cb NotImplementedError \n' },
    },
    // Node's empty stdin here is `/dev/null`, which takes a position; rifty's is a pipe.
    'fs.read of fd 0, a position': { owner: STDIN, here: { stderr: 'cb ESPIPE\n' } },
    'stdin, piped': {
      owner: STDIN,
      here: {
        stderr: 'error NotImplementedError/isolate-host.fs.read-stdin\nclose \nopen number\n',
      },
    },
    stdout: { owner: STDIO_CLOSE, here: { stderr: 'finish \nerror EBADF/close\nclose \n' } },
  };
  it('has its cases', () => expect(cases).toHaveLength(16));
  for (const name of cases)
    test(name, { timeout: 60_000 }, async () => {
      const node = await inNode(text, [name]);
      const guest = await inIsolate(text, [name]);
      const pin = PINS[name];
      expect(guest).toEqual({ ...node, ...pin?.here });
      if (pin !== undefined) expect(guest, pin.owner).not.toEqual(node);
    });
});

/** The libraries' installed closures, each in a directory of its own beside the program (`review.cjs`). */
function libraries(): Map<string, Uint8Array> {
  const store = join(here, '../../../node_modules/.pnpm');
  const files = new Map<string, Uint8Array>();
  for (const [dir, name, version] of [
    ['eos', 'end-of-stream', '1.4.5'],
    ['rs3', 'readable-stream', '3.6.2'],
    ['rs4', 'readable-stream', '4.7.0'],
  ] as const)
    for (const [path, data] of closureFiles(
      name,
      realpathSync(join(store, `${name}@${version}/node_modules/${name}`)),
    ))
      files.set(`${dir}/${path}`, data);
  return files;
}
describe('PR #516’s outside review, rounds 1 and 2: the hand-written file stream’s findings', () => {
  it('each row is Node’s', { timeout: 120_000 }, async () => {
    const files = libraries().set('main.cjs', Buffer.from(fixture('review')));
    const dir = mkdtempSync(join(tmpdir(), 'fs-streams-review-'));
    let node: string;
    try {
      for (const [path, data] of files) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), data);
      }
      const r = await nodeRun(['main.cjs'], { cwd: dir, env: {} });
      expect([r.status, r.stderr]).toEqual([0, '']);
      node = r.stdout;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const sb = await createSandbox();
    try {
      for (const [path, data] of files) await sb.writeFile(`/workspace/${path}`, data);
      const r = await sb.exec('main.cjs', { args: [TURNS], timeoutMs: 60_000 });
      expect([r.exitCode, r.stderr]).toEqual([0, '']);
      expect(rowsOf(node).size).toBe(30);
      expect(Object.fromEntries(rowsOf(r.stdout))).toEqual(Object.fromEntries(rowsOf(node)));
    } finally {
      await sb.destroy();
    }
  });
});

describe('repros', () => {
  it('the drafts this unit absorbs', { timeout: 120_000 }, () =>
    check({ text: fixture('drafts'), turns: true, rows: 34 }),
  );

  // PR #437's parity case and PR #434's two, their programs with no clock (`<row>: <events>`).
  for (const [id, lines, pins] of [
    [
      'read-stream',
      21,
      [
        {
          owner: OPEN_FILE,
          node: 'unlink-in-data: open:number | ready | data B4:abcd | exists=false | data B4:efgh | data B2:ij | end | close',
          here: 'unlink-in-data: open:number | ready | data B4:abcd | exists=false | error:ENOENT:read | close',
        },
      ],
    ],
    ['read-stream-close', 42, []],
    ['write-stream-close', 27, []],
  ] as const)
    it(`PR #434/#437: ${id}`, { timeout: 120_000 }, async () => {
      const node = await inNode(fixture(id));
      // 42 streams at once: more turns than a cell needs.
      const guest = await inIsolate(fixture(id), ['400']);
      expect([node.exit, node.stderr, guest.exit, guest.stderr]).toEqual(['0', '', '0', '']);
      const [a, b] = [node.stdout.trimEnd().split('\n'), guest.stdout.trimEnd().split('\n')];
      expect(a).toHaveLength(lines);
      const diff = a.flatMap((line, i) => (line === b[i] ? [] : [{ node: line, here: b[i] }]));
      expect([b.length, diff]).toEqual([lines, pins.map((p) => ({ node: p.node, here: p.here }))]);
    });

  it('every parity case over an fs stream outside cases/stream', { timeout: 180_000 }, async () => {
    for (const name of [
      'fs/async-write-buffer-moment',
      'fs/createreadstream-byte-range',
      'fs/read-stream-abort-destroy',
      'fs/read-stream-chunk-ownership',
      'fs/read-utf8-bom',
      'fs/stream-string-options-encoding',
      'fs/streams-flags-relative-cwd',
      'fs/write-stream-chunk-kinds-end-semantics',
      'fs/write-stream-destroy-events',
      'fs/write-view-bytes-intrinsics',
      'fs/write-view-bytes-patched-intrinsics',
      'readline/bom-lines',
    ])
      await parityCase(name);
  });
});
async function parityCase(name: string): Promise<void> {
  const url = new URL(`../../../tools/node-parity-runner/cases/${name}.case.ts`, import.meta.url);
  const c = (await import(url.href)).default as {
    readonly code: string;
    readonly cwd?: string;
    readonly setup?: { readonly files?: Readonly<Record<string, string>> };
  };
  // The case's files written by the program itself, its directory entered, on both sides.
  const text = `{
  const fs = require('node:fs');
  const path = require('node:path');
  for (const [f, data] of Object.entries(${JSON.stringify(c.setup?.files ?? {})})) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  }
  process.chdir(${JSON.stringify(c.cwd === undefined ? '.' : c.cwd.replace(/^\//, ''))});
}
(() => {${c.code}
})();`;
  const node = await inNode(text);
  const guest = await inIsolate(text);
  expect({ name, exit: guest.exit, out: guest.stdout }).toEqual({
    name,
    exit: node.exit,
    out: node.stdout,
  });
  expect([node.exit, node.stderr, guest.stderr], name).toEqual(['0', '', '']);
}

/** An uncaught error's report below Node's excerpt, its fields by name (Node's order is its native's). */
const report = (stderr: string): string[] =>
  stderr
    .replace(/^ {4}at .*\n/gm, '')
    .replace(/^Node\.js v.*$/m, 'Node.js <version>')
    .replace(/^(?:node:events|\S*main\.cjs):\d+\n.*\n *\^+\n/, '')
    .replace(/\(node:\d+\)/g, '(node:<pid>)')
    // Declared (compat isolate-host.md «a thrown value's report», `process.argv0`).
    .replace(' instance at: {', ' instance at:')
    .replace('(Use `rifty ', '(Use `node ')
    .split('\n')
    .map((l) => l.replace(/,$/, ''))
    .filter((l) => l !== '')
    .sort();
describe('a program that ends around an fs stream', async () => {
  const text = fixture('ends');
  const cases = JSON.parse((await inNode(text, ['list'])).stdout) as string[];
  it('has its cases', () => expect(cases).toHaveLength(15));
  for (const name of cases)
    test(name, { timeout: 60_000 }, async () => {
      const node = await inNode(text, [name]);
      const guest = await inIsolate(text, [name]);
      expect({ ...guest, stderr: report(guest.stderr) }).toEqual({
        ...node,
        stderr: report(node.stderr),
      });
    });
});
