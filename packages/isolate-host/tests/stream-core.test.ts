/**
 * The isolate guest's `node:stream` is Node v24.16.0's generated core (unit 8c-i,
 * docs/backlog/runtime-js/stream-core-node-sources-isolate.md): the goal's matrices, 8a's programs and
 * every parity `cases/stream` case, each by live `node <file>` and a sandbox `exec` of the same file,
 * compared whole by 8a's comparator (`tests/integration/node-streams-differential/compare.ts`): exit,
 * stderr without frames and the version line, every stdout line. What differs is pinned beside Node's
 * value with its owner; a pin that turns equal is red. `m7`, `m9`, `m10`: `abort-event-target.test.ts`;
 * 8b's consumer programs and the carrier: `streams-scenario.test.ts`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type Observation,
  type Pin,
  type Race,
  compareColumns,
  stderrWithoutFrames,
} from '../../../tests/integration/node-streams-differential/compare.ts';
import { createSandbox } from '../src/index.ts';
import ceilings from './stream-core-ceilings.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const FIXTURES = join(here, 'fixtures/streams-scenario');
const PROGRAMS = join(repo, 'tests/integration/node-streams-differential/programs');
const CASES = join(repo, 'tools/node-parity-runner/cases/stream');
const program = (file: string): string => readFileSync(join(PROGRAMS, file), 'utf8');

// Owners (backlog items and ADR-0557's ceilings).
const TICK = 'runtime-js/next-tick-order-as-node';
const READ = '9r runtime-js/fs-read-stream-node-source';
const WRITE = '9w runtime-js/fs-write-stream-node-source';
const INSPECT = 'runtime-js/inspect-default-format-gaps';
const IDENTITY = 'runtime-js/process-versions-node-honesty';
const CEILING = 'ADR-0557: web streams are a loud ceiling in the isolate (compat isolate-host.md)';
const STDIO_OWNER = 'runtime-js/process-stdio-writable-end-surface';
const INTRINSICS = 'runtime-js/post-guest-paths-use-replaceable-intrinsics';
const REPORT =
  "a thrown value's report (compat isolate-host.md): Node prints the throw's source line above it";

/** `text` with the only occurrence of `from` as `to`. */
function swap(text: string, from: string, to: string): string {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`${parts.length - 1} of ${from}`);
  return parts.join(to);
}
/** A program's rows `names` alone (its `const row = (name, fn) => rows.push([name, fn]);`). */
const onlyRows = (text: string, names: readonly string[]): string =>
  swap(
    text,
    'const row = (name, fn) => rows.push([name, fn]);',
    `const row = (name, fn) => ${JSON.stringify(names)}.includes(name) && rows.push([name, fn]);`,
  );
/** A case that meets a web-stream ceiling: the guest's whole outcome. */
interface Ceiling {
  readonly exit: string;
  readonly stderr: string;
  readonly lines: readonly string[];
}
interface Item {
  readonly id: string;
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  readonly args?: readonly string[];
  readonly exit?: number;
  readonly pins?: readonly Pin[];
  readonly races?: readonly Race[];
}
const one = (id: string, text: string, more: Partial<Item> = {}): Item => ({
  id,
  files: { 'main.cjs': text },
  entry: 'main.cjs',
  ...more,
});
/** A pin of one `<row> => <value>` line. */
const row = (owner: string, name: string, node: string, rifty: string): Pin => ({
  owner,
  at: 'line',
  node: `${name} => ${node}`,
  rifty: [`${name} => ${rifty}`],
});

const at = (o: { exit: string; stderr: string; stdout: string }): Observation => ({
  exit: o.exit,
  // Node's version line, the last of a fatal report: the guest names its own version.
  stderr: stderrWithoutFrames(o.stderr).replace(/^Node\.js v\d+\.\d+\.\d+$/m, 'Node.js <version>'),
  stdout: o.stdout.split('\n'),
  files: [],
});
function inNode(item: Item, flags: readonly string[] = []): Observation {
  const dir = mkdtempSync(join(tmpdir(), 'stream-core-'));
  try {
    for (const [name, text] of Object.entries(item.files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    const r = spawnSync(process.execPath, [...flags, item.entry, ...(item.args ?? [])], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
      env: { PATH: '/usr/bin:/bin' },
    });
    return at({ exit: String(r.status), stderr: r.stderr, stdout: r.stdout });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
async function inIsolate(item: Item): Promise<Observation> {
  const sb = await createSandbox();
  try {
    for (const [name, text] of Object.entries(item.files))
      await sb.writeFile(`/workspace/${name}`, text);
    const r = await sb.exec(item.entry, { args: [...(item.args ?? [])], timeoutMs: 60_000 });
    return at({
      exit: String(r.termination ?? r.exitCode),
      stderr: r.stderr,
      stdout: r.stdout,
    });
  } finally {
    await sb.destroy();
  }
}
async function check(item: Item): Promise<void> {
  const node = inNode(item);
  const verdict = compareColumns(
    { node, nodeCore: node, rifty: await inIsolate(item) },
    { exit: String(item.exit ?? 0), races: item.races ?? [], pins: item.pins ?? [] },
  );
  expect(verdict, JSON.stringify(verdict, null, 1)).toEqual({
    oracle: [],
    differs: [],
    unpinnedEqual: [],
  });
}
/** Several at once only where that starves no other file of the job (8a's differential does the same). */
const test = availableParallelism() >= 16 ? it.concurrent : it;
const all = (items: readonly Item[]): void => {
  for (const item of items) test(item.id, { timeout: 180_000 }, () => check(item));
};

const fixture = (id: string, more: Partial<Item> = {}): Item =>
  one(id, readFileSync(join(FIXTURES, `${id}.cjs`), 'utf8'), more);

describe('the goal’s matrices on plain streams', () => {
  all([
    fixture('m1-lifecycle'),
    one('m1-hooks-matrix', program('m1-hooks-matrix.cjs'), {
      races: [
        {
          id: 'destroy-timers',
          why: 'a 1 ms and a 3 ms timer fire in one loop turn or two (8a’s differential)',
          outcomes: [
            'D,sync errored=e,t1,Dcb,error e,close',
            'D,sync errored=e,Dcb,error e,close,t1',
          ].map((v) => ({ lines: [`Writable async _destroy callback => ${v}`] })),
        },
      ],
    }),
    fixture('m2-core-members', {
      pins: [
        row(
          READ,
          'fs.ReadStream readableFlowing/isPaused: new, on(data), pause, resume',
          'new null/false,on(data) true/false,pause false/true,resume true/false',
          'new undefined/no isPaused,on(data) undefined/no isPaused,threw r.pause is not a function',
        ),
        row(
          WRITE,
          'fs.WriteStream writableNeedDrain',
          'start false,below false,over true,drain false',
          'start undefined,below undefined,over undefined,drain undefined',
        ),
      ],
    }),
    fixture('m3-legacy-stream', {
      pins: [row(WRITE, 'fs streams instanceof Stream', 'true,true', 'false,false')],
    }),
    fixture('m6-transform-duplex'),
    fixture('m8-constructor-options'),
  ]);
});

// 8a's programs without their fs streams (today's classes here until 9r and 9w); the rows run from a
// timer: while the main module's promise is pending, rifty's loader reads live intrinsics itself.
const P1 = swap(
  swap(
    swap(
      program('p1-intrinsics-replaced.cjs'),
      `  const rs = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 4 });
  for await (const c of rs) read += c;
`,
      '',
    ),
    'else\n  (async () => {',
    'else\n  setTimeout(async () => {',
  ),
  '    }\n  })();\n',
  '    }\n  }, 5);\n',
);
/** A program's `--list`, run by Node from a directory of its own. */
function listed(text: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'stream-core-list-'));
  try {
    writeFileSync(join(dir, 'main.cjs'), text);
    return spawnSync(process.execPath, ['main.cjs', '--list'], { cwd: dir, encoding: 'utf8' })
      .stdout.split('\n')
      .filter((name) => name !== '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// A `marked` row names the caller by its file: the guest's frames are all the bundle's.
const P1_ROWS = listed(P1).filter((name) => !name.endsWith(' marked'));
/** io's `Buffer` reads these live. */
const P1_PINS: Readonly<Record<string, string>> = {
  'TextEncoder.prototype.encode throws': 'threw replaced encode called',
  '%TypedArray%.prototype.set throws': 'threw replaced set called',
  '%TypedArray%.prototype.subarray throws': 'threw replaced subarray called',
};
const P4_ROWS = [
  'Duplex.from(Blob): text',
  'validator error: first stack frame (hidden validator frames)',
  'destroy(err) on an errored stream: aggregate',
  "a guest's util.inspect/format after load: an ERR_* text",
];
const P4 = onlyRows(program('p4-binding-paths.cjs'), P4_ROWS);
const warned = (event: string): string =>
  `(node:<pid>) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 ${event} listeners added to [PassThrough]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit\n`;
const E3 = (argv0: string): string =>
  `${warned('end')}(Use \`${argv0} --trace-warnings ...\` to show where the warning was created)\n${warned('data')}`;
const REPORT_LINE = (node: string, rifty: string): Pin => ({
  owner: REPORT,
  at: 'stderr',
  node,
  rifty: [rifty],
});

const p1Pins = (name: string): Pin[] => {
  const ended = /^Array\.prototype\.(shift|splice) throws$/.exec(name)?.[1];
  if (ended !== undefined) {
    const report = `Error: replaced ${ended} called\n\nNode.js <version>\n`;
    return [REPORT_LINE(`\n${report}`, report)];
  }
  const rifty = P1_PINS[name];
  return rifty === undefined ? [] : [row(INTRINSICS, name, 'A.B.C. 12  finished:ok', rifty)];
};

describe('8a’s programs', () => {
  it('p1 has its rows', () => expect(P1_ROWS).toHaveLength(46));
  all([
    one('p2 emitter store', program('p2-emitter-store.cjs')),
    one('p3 function names', program('p3-function-names.cjs'), {
      pins: [
        row(
          INSPECT,
          'Readable',
          '"Readable"/1 [Function: Readable] { ReadableState: [Function: ReadableState], _fromList: [Function: fromList], from: [Function (anonymous)], fromWeb: [Function (anonymous)], toWeb: [Function (anonymous)], wrap: [Function (anonymous)] }',
          '"Readable"/1 [Function: Readable]',
        ),
        row(
          INSPECT,
          'pipeline',
          '"pipeline"/0 [Function: pipeline] { Symbol(nodejs.util.promisify.custom): [Getter] }',
          '"pipeline"/0 [Function: pipeline]',
        ),
        row(
          READ,
          'fs.ReadStream',
          '"ReadStream"/2 [Function: ReadStream]',
          '"FileReadStream"/1 [Function: FileReadStream]',
        ),
        row(
          WRITE,
          'fs.WriteStream',
          '"WriteStream"/2 [Function: WriteStream]',
          '"FileWriteStream"/1 [Function: FileWriteStream]',
        ),
      ],
    }),
    one('p4 binding paths (core rows)', P4),
    one('e1 unhandled error', program('e1-unhandled-error.cjs'), {
      exit: 1,
      pins: [
        REPORT_LINE(
          "\nError: boom\nEmitted 'error' event on Readable instance at:\n\nNode.js <version>\n",
          "Error: boom\nEmitted 'error' event on Readable instance at:\n\nNode.js <version>\n",
        ),
      ],
    }),
    one('e2 unhandled non-error', program('e2-unhandled-non-error.cjs'), {
      exit: 1,
      pins: [
        REPORT_LINE(
          "\nError [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')\n  code: 'ERR_UNHANDLED_ERROR',\n  context: 'str'\n}\n\nNode.js <version>\n",
          "Error [ERR_UNHANDLED_ERROR]: Unhandled error. ('str') {\n  code: 'ERR_UNHANDLED_ERROR',\n  context: 'str'\n}\n\nNode.js <version>\n",
        ),
      ],
    }),
    one('e3 max listeners', program('e3-max-listeners.cjs'), {
      pins: [
        // `process.argv0` is rifty's in the hint; the warnings are Node's.
        { owner: IDENTITY, at: 'stderr', node: E3('node'), rifty: [E3('rifty')] },
      ],
    }),
    one('e4 emitter surface', program('e4-emitter-surface.cjs')),
    ...P1_ROWS.map((name) =>
      one(`p1 ${name}`, P1, {
        args: [`--only=${name}`],
        exit: /^Array\.prototype\.(?:shift|splice) throws$/.test(name) ? 1 : 0,
        pins: p1Pins(name),
      }),
    ),
    ...(
      [
        [
          'Readable.map().toArray() beside 12 promise jobs',
          'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,m2,done1,2',
          'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,m2,c11,done1,2',
        ],
        [
          'stream/promises.pipeline beside 12 promise jobs',
          'got x,c0,c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,done',
          'c0,got x,c1,c2,done,c3,c4,c5,c6,c7,c8,c9,c10,c11',
        ],
        [
          'ticks and promise jobs queued in a for await body',
          'ita,pAa,itb,pAb,tickAa,tickAb,loop end',
          'ita,tickAa,pAa,itb,tickAb,pAb,loop end',
        ],
        [
          'a tick queued from a microtask, beside a promise job and a stream end',
          'm,p,tick,end',
          'm,tick,end,p',
        ],
      ] as const
    ).map(([name, node, rifty]) =>
      one(`t1 ${name}`, program('t1-tick-order.cjs'), {
        args: [`--only=${name}`],
        pins: [row(TICK, name, node, rifty)],
      }),
    ),
    ...listed(program('t1-tick-order.cjs'))
      .filter((name) => name.startsWith('main'))
      .map((name) => one(`t1 ${name}`, program('t1-tick-order.cjs'), { args: [`--only=${name}`] })),
  ]);
});

interface ParityCase {
  readonly code: string;
  readonly kind?: string;
  readonly stdin?: readonly Uint8Array[];
  readonly setup?: { readonly files?: Readonly<Record<string, string>> };
}
/** Not run: `pipe-process-stdio-exit`, a CLI `-e` case (`node -e`'s exit, not the core). */
const NOT_RUN = ['pipe-process-stdio-exit.case.ts'];
/**
 * A declared isolate variant of the cases that meet a ceiling (the cases themselves, as the parity lane runs
 * them, are untouched): a rejection nobody holds is lost when the GC collects its promise before the task ends
 * (exit 0, no output; which case loses is the heap's phase, so it moves with the guest's bytes: compat
 * isolate-host.md «Unhandled rejection whose promise the GC collects before its task ends»). Such a row, red in
 * 0.7–100 % of its runs by that phase, proves nothing, so here the program holds the promise of its body; the loss itself,
 * on demand: `lost.mjs` beside its owner `distribution/isolate-host-unhandled-rejection-lost-to-gc`.
 */
const held = (code: string): string =>
  code.replace(/^(\s*)\(async \(\) => \{/m, '$1globalThis.__held = (async () => {');
describe('every parity cases/stream case', async () => {
  const names = readdirSync(CASES).filter((n) => n.endsWith('.case.ts') && !NOT_RUN.includes(n));
  it('is run or listed', () => expect([names.length, NOT_RUN.length]).toEqual([69, 1]));
  const cases = await Promise.all(
    names.map(
      async (name) =>
        [
          name,
          (await import(pathToFileURL(join(CASES, name)).href)).default as ParityCase,
        ] as const,
    ),
  );
  for (const [name, c] of cases)
    test(name, { timeout: 180_000 }, async () => {
      expect(c.kind ?? 'cjs', 'a plain CommonJS case').toBe('cjs');
      expect(c.stdin?.length ?? 0, 'no input').toBe(0);
      const ceiling = (ceilings as Readonly<Record<string, Ceiling>>)[name];
      const item: Item = {
        id: name,
        files: {
          ...c.setup?.files,
          'main.js': ceiling === undefined ? c.code : held(c.code),
        },
        entry: 'main.js',
      };
      if (ceiling === undefined) return check(item);
      const node = inNode(item);
      expect(node.exit).toBe('0');
      const rifty = await inIsolate(item);
      // A loud ceiling is the whole difference: rifty's lines are Node's up to it.
      expect({
        exit: rifty.exit,
        stderr: rifty.stderr,
        lines: rifty.stdout.filter((l) => l !== ''),
      }).toEqual(ceiling);
      expect(rifty.stderr).toContain('Not implemented: ');
    });
  it('each declared ceiling names a case', () =>
    expect(Object.keys(ceilings).filter((name) => !names.includes(name))).toEqual([]));
});

const own = (id: string, more: Partial<Item> = {}): Item =>
  one(id, readFileSync(join(here, `fixtures/stream-core/${id}.cjs`), 'utf8'), more);
const HOOK =
  'runtime-js/node-source-error-text-lost-without-stack-hook (declared, the manager 2026-12-01)';
const TEXT = "The property 'options.highWaterMark' is invalid. Received -1";
const BAD = "new (require('stream').Readable)({ highWaterMark: -1 })";
/** A caught error by `String`, message and code, first stack line, first inspect line. */
const KEYED =
  "console.log('s =>', String(e)); console.log('m =>', e.message, e.code); console.log('k =>', e.stack.split('\\n')[0]); console.log('i =>', require('util').inspect(e).split('\\n')[0]);";
/** An uncaught core error's report below `head`: Node's excerpt and blank line are its loader's. */
const reported = (head: string): string =>
  `${head}\n  code: 'ERR_INVALID_ARG_VALUE'\n}\n\nNode.js <version>\n`;
const WRITE_AFTER_END = (head: string, at: string): string =>
  `${head}: write after end\nEmitted 'error' event${at}\n  code: 'ERR_STREAM_WRITE_AFTER_END'\n}\n\nNode.js <version>\n`;

const STDIO = readFileSync(join(here, 'fixtures/stream-core/stdio-writable.cjs'), 'utf8');

describe('the core in this realm', () => {
  all([
    // Node's `Buffer` reads no species; rifty's does, live.
    own('captured', {
      pins: [
        row(
          INTRINSICS,
          'bytes',
          'Bufferhi',
          'threw TypeError|undefined|object.constructor[Symbol.species] is not a constructor',
        ),
      ],
    }),
    own('functions', {
      pins: [
        row(
          '8a’s binding of `internal/util/types`: Node’s name, not its text (declared: ADR-0575 §2)',
          'stream._isUint8Array',
          String.raw`["isUint8Array",1,"function isUint8Array(value) {\n  return TypedArrayPrototypeGetSymbolToStringTag(value) === 'Uint8Array';\n}"]`,
          String.raw`["isUint8Array",1,"(value) => TypedArrayPrototypeGetSymbolToStringTag(value) === \"Uint8Array\""]`,
        ),
      ],
    }),
    own('members', {
      pins: [
        row(
          'runtime-js/stream-core-and-events-two-internal-errors',
          'AbortError of events.once and of addAbortSignal',
          'AbortError AbortError true true true',
          'AbortError AbortError false false false',
        ),
      ],
    }),
    own('collisions'),
    own('receivers'),
    ...['stdout', 'stderr'].flatMap((name) =>
      [
        'pairShape',
        'pairWrite',
        'composeRead',
        'fromRead',
        'composeWrite',
        'composeTwo',
        'isWritable',
        'member',
        'prototype',
      ].map((op) =>
        one(`process.${name} under the core: ${op}`, STDIO, {
          args: [op, name],
          // Node's accessor is two classes up; here the prototype between owns it, and no `constructor`.
          pins:
            op === 'prototype'
              ? [
                  row(
                    STDIO_OWNER,
                    `${op} ${name}`,
                    'true,1,0,not own,true,false',
                    'true,1,0,own,false,false',
                  ),
                ]
              : [],
        }),
      ),
    ),
    // Node takes no third value; live Node with rifty's ticks does (`fixtures/rifty-ticks.cjs`).
    own('absorbed-drafts', {
      pins: [
        row(
          TICK,
          'duplex-from-source-ownership',
          'cold,1,true,false,next0,next1,16,0',
          'cold,1,true,false,next0,next1,next2,16,0',
        ),
      ],
    }),
    own('consumers'),
    own('own-web-streams'),
    one('an uncaught core error, a function in the slot', BAD, {
      exit: 1,
      pins: [
        REPORT_LINE(
          `\n${reported(`TypeError [ERR_INVALID_ARG_VALUE]: ${TEXT}`)}`,
          reported(`TypeError [ERR_INVALID_ARG_VALUE]: ${TEXT}`),
        ),
      ],
    }),
    // Node's inspect wraps a stack with no frame in brackets.
    one(
      'a guest’s own hook',
      `Error.prepareStackTrace = (e, f) => 'HOOK ' + e.message + (f.length > 0); try { ${BAD} } catch (e) { ${KEYED} }`,
      {
        pins: [row(INSPECT, 'i', `[HOOK ${TEXT}true] {`, `HOOK ${TEXT}true`)],
      },
    ),
    one(
      'the hook emptied: a caught core error',
      `Error.prepareStackTrace = undefined; try { ${BAD} } catch (e) { ${KEYED} }`,
      {
        pins: [
          row(HOOK, 'k', `TypeError [ERR_INVALID_ARG_VALUE]: ${TEXT}`, 'TypeError'),
          row(HOOK, 'i', `TypeError [ERR_INVALID_ARG_VALUE]: ${TEXT}`, 'TypeError'),
        ],
      },
    ),
    one('the hook emptied: an uncaught core error', `Error.prepareStackTrace = undefined; ${BAD}`, {
      exit: 1,
      pins: [
        {
          owner: HOOK,
          at: 'stderr',
          node: `\n${reported(`TypeError [ERR_INVALID_ARG_VALUE]: ${TEXT}`)}`,
          rifty: [reported('TypeError')],
        },
      ],
    }),
    one(
      'the hook deleted: a string message keeps its text',
      "delete Error.prepareStackTrace; const w = new (require('stream').Writable)({ write() {} }); w.end(); w.write('x');",
      {
        exit: 1,
        pins: [
          {
            owner: HOOK,
            at: 'stderr',
            node: `\n${WRITE_AFTER_END('Error [ERR_STREAM_WRITE_AFTER_END]', ' on Writable instance at:')}`,
            rifty: [WRITE_AFTER_END('Error', ' on Writable instance at: {')],
          },
        ],
      },
    ),
  ]);
});

/** Node's core over today's fs streams (map §Regression risk, windows): loud, each value measured. */
/**
 * A forbidden outcome, pinned: under rifty's tick order Node's own core never calls back where Node's
 * does. A row stands only while it is what live Node gives with that order (owner TICK); main threw
 * `TypeError` at a generator stage, and hung in `wrap()` too.
 */
describe('hangs of the tick order', () => {
  const HANGS: Readonly<Record<string, string>> = {
    'a failing generator into a closed writable': 'cb EX',
    'a failing generator into a finished writable': 'cb ERR_STREAM_WRITE_AFTER_END',
    'promises.pipeline of it into a finished writable, autoDestroy: false':
      'rejects ERR_STREAM_WRITE_AFTER_END',
    'inside a promise job: end(cb) after destroy() of a pending write and end(chunk)':
      'cb ERR_STREAM_DESTROYED',
    'for await over wrap() of a Readable.from aborted a few turns ago': 'threw ABORT_ERR',
  };
  const item = own('tick-order-hangs');
  it('each shape is listed', () =>
    expect(JSON.parse(inNode({ ...item, args: ['list'] }).stdout[0] ?? '')).toEqual(
      Object.keys(HANGS),
    ));
  for (const [shape, line] of Object.entries(HANGS))
    it(`${shape}: ${TICK}`, async () => {
      const program = { ...item, args: [shape] };
      const said = (o: Observation): readonly string[] => [o.exit, o.stderr, ...o.stdout];
      expect(said(inNode(program))).toEqual(['0', '', line, '']);
      const ticks = said(inNode(program, ['-r', join(here, 'fixtures/rifty-ticks.cjs')]));
      expect(ticks).toEqual(['0', '', 'does not settle', '']);
      expect(said(await inIsolate(program))).toEqual(ticks);
    });
});

describe('toWeb over a guest’s web-stream classes', () => {
  // A real polyfill may set some of the classes: `toWeb` needs the streams', and takes a strategy of its own.
  const NEEDS: Readonly<Record<string, readonly string[]>> = {
    'Readable.toWeb bytes': ['ReadableStream'],
    'Readable.toWeb objects': ['ReadableStream'],
    'Writable.toWeb': ['WritableStream'],
    'Writable.toWeb objects': ['WritableStream'],
    'Duplex.toWeb': ['WritableStream', 'ReadableStream'],
  };
  it('each subset: Node’s values, or the ceiling of the class it lacks', async () => {
    const item = own('partial-web-streams');
    const node = inNode(item).stdout.filter((l) => l !== '');
    expect(node).toHaveLength(160);
    const here = await inIsolate(item);
    expect(here.exit).toBe('0');
    expect(here.stdout.filter((l) => l !== '')).toEqual(
      node.map((line) => {
        const [, op, set] = /^(.*) \{(.*)\} => /.exec(line) as unknown as [string, string, string];
        const lacks = NEEDS[op]?.find((name) => !set.split(',').includes(name));
        return lacks === undefined ? line : `${op} {${set}} => ceiling isolate-host.${lacks}`;
      }),
    );
    // Of a byte chunk and of an object, a strategy the guest set or not.
    expect(here.stderr).toContain('sizes 65536/2,1/1,65536/1');
  });
});

describe('the window until 9r and 9w', () => {
  const FS_READ = 'Readable.from(fs.ReadStream) / toArray';
  all([
    one(
      'm4 Readable.from(fs.ReadStream)',
      onlyRows(readFileSync(join(FIXTURES, 'm4-readstream.cjs'), 'utf8'), [FS_READ]),
      {
        pins: [
          {
            owner: READ,
            at: 'stdout',
            node: `${FS_READ} => hello\n`,
            rifty: [
              // The class is no iterable for Node's `from`; its read path is the ceiling.
              `uncaught 1 => Not implemented: isolate-host.ReadableStream (not available \n${FS_READ} => threw ERR_INVALID_ARG_TYPE:The "iterable" argument must be an instance of Iterable. Rec\n`,
            ],
          },
        ],
      },
    ),
    // No `_writableState` for the abort to reach.
    one(
      'pipeline into an fs.WriteStream, aborted',
      "const ac = new AbortController(); const { Readable } = require('stream'); require('stream/promises').pipeline(Readable.from(['a', 'b']), require('fs').createWriteStream('n4.txt'), { signal: ac.signal }).then(() => console.log('cb => ok'), (e) => console.log('cb =>', e.code)); ac.abort();",
      { pins: [row(WRITE, 'cb', 'ABORT_ERR', 'ERR_STREAM_PREMATURE_CLOSE')] },
    ),
    fixture('w1-fs-windows', {
      pins: [
        row(WRITE, 'ws instanceof Writable / isWritable', 'true,true', 'false,true'),
        row(
          READ,
          'callback pipeline(rs, ws): cb, destroyed/closed, bytes',
          'cb none,destroyed=true,closed=true,bytes=100000',
          'cb NotImplementedError,destroyed=true,closed=true,bytes=0',
        ),
        row(
          READ,
          'callback pipeline(rs, PassThrough, ws): cb, bytes',
          'cb none,bytes=100000',
          'cb NotImplementedError,bytes=0',
        ),
        row(
          READ,
          'promises.pipeline(rs, async gen, ws)',
          'resolved,bytes=100000',
          'threw NotImplementedError',
        ),
        row(
          READ,
          'ws.destroy(err) mid-pipe: error event on ws',
          'ws error EX',
          'ws error NotImplementedError',
        ),
      ],
    }),
  ]);
});
