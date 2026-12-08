/**
 * Declared (backlog runtime-js/fs-async-op-io-rounds): an abort that arrives after an fs
 * operation's first host turn — from an immediate or a sibling fs completion — is too late in rifty:
 * a write completes `ok` with its data, a caller's-fd read delivers its bytes, a path read is
 * `ABORT_ERR` (its completion check). Node, whose open is its own round trip, stops (`ABORT_ERR`, the
 * open alone) or has already finished, by the context the call is made from (counts: that item); and, before its open, a write reads its
 * signal and a read takes its bytes (Node: after the open round trip, after its late reads).
 * Each row pins rifty's line (`rifty`, red when rounds are modelled) and asserts of Node a line
 * that held in every measured run, or, where Node races, an invariant every measured run kept
 * (`node.invariant`, asserted of Node's line and rifty's alike).
 */
import type { ParityCase } from '../../src/types.ts';

export type TooLate = {
  readonly name: string;
  readonly case: ParityCase;
  /** rifty's line, every host: red when rounds are modelled. */
  readonly rifty: string;
  /**
   * Node, declared once for every carrier: its line where it held in every measured run (asserted
   * in-process, on the isolate and, as `nodeStdout`, on Workbench and SDK), or, where Node races, an
   * invariant every measured run kept (`broken`: the clause a line breaks, null when it holds),
   * asserted of live Node's line and rifty's on every carrier (`nodeInvariant` on the browser rows).
   */
  readonly node:
    | { readonly holds: string; readonly line: string; readonly exit?: number }
    | { readonly invariant: Invariant };
};

/** A property of a racing row's stdout: `broken` names the clause a line breaks, null when it holds. */
export type Invariant = {
  readonly text: string;
  readonly broken: (stdout: string) => string | null;
};

/** A write's code agrees with the file's bytes: `ok` ↔ its data, `ABORT_ERR` ↔ none (`""`). */
const writeAgrees = (code: string, bytes: string, data: string): boolean =>
  (code === 'ok' && bytes === JSON.stringify(data)) || (code === 'ABORT_ERR' && bytes === '""');

// A: a sibling rejection aborts the shared signal (main module).
const siblingRejection = `const fs = require('node:fs');
const ac = new AbortController();
const { signal } = ac;
Promise.allSettled([
  fs.promises.readFile('missing.txt', { signal }).catch((e) => {
    ac.abort();
    throw e;
  }),
  fs.promises.writeFile('h.txt', 'new', { signal }),
]).then((r) => {
  const outcome = r.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason.code)).join(' ');
  console.log('A ' + outcome + ' ' + JSON.stringify(fs.readFileSync('h.txt', 'utf8')));
});
`;

// B: the first read's callback aborts the signal a write and a second read share.
const siblingCallback = `const fs = require('node:fs');
fs.writeFileSync('b.txt', 'old');
fs.writeFileSync('r.txt', 'r');
const ac = new AbortController();
const { signal } = ac;
const out = {};
let n = 0;
const done = (k) => (e) => {
  out[k] = e ? e.code : 'ok';
  if (k === 'r1') ac.abort();
  if (++n < 3) return;
  const rows = ['w', 'r1', 'r2'].map((x) => x + '=' + out[x]).join(' ');
  console.log('B ' + rows + ' ' + JSON.stringify(fs.readFileSync('b.txt', 'utf8')));
};
fs.readFile('r.txt', { signal }, done('r1'));
fs.writeFile('b.txt', 'new', { signal }, done('w'));
fs.readFile('r.txt', { signal }, done('r2'));
`;

// S2: a caller's-fd read aborted in an immediate; the fd's next read shows what was consumed.
const fdReadImmediate = `const fs = require('node:fs');
const { Buffer } = require('node:buffer');
const { setImmediate } = require('node:timers');
(async () => {
  await fs.promises.stat('.');
  fs.writeFileSync('p.txt', 'abcdef');
  const fd = fs.openSync('p.txt', 'r');
  const ac = new AbortController();
  fs.readFile(fd, { signal: ac.signal, encoding: 'utf8' }, (e, v) => {
    const next = fs.readSync(fd, Buffer.alloc(16));
    fs.closeSync(fd);
    console.log('S2 ' + (e ? e.code : 'ok ' + JSON.stringify(v)) + ' next=' + next);
  });
  setImmediate(() => ac.abort());
})();
`;

// Writes aborted in an immediate after a call made from an fs completion.
const writeImmediate = `const fs = require('node:fs');
const { setImmediate } = require('node:timers');
const rows = [
  ['writeFile', (d) => fs.writeFile('f.txt', 'new', { signal: d.signal }, d.cb)],
  ['appendFile', (d) => fs.appendFile('f.txt', '+', { signal: d.signal }, d.cb)],
  ['promises.writeFile', (d) => fs.promises.writeFile('f.txt', 'new', { signal: d.signal }).then(() => d.cb(null), d.cb)],
  ['promises.appendFile', (d) => fs.promises.appendFile('f.txt', '+', { signal: d.signal }).then(() => d.cb(null), d.cb)],
];
(async () => {
  // From the main module Node's open can win the race (callback writeFile ok 115/300).
  await fs.promises.stat('.');
  for (const [name, run] of rows) {
    fs.writeFileSync('f.txt', 'old');
    const ac = new AbortController();
    const code = await new Promise((cb) => {
      run({ signal: ac.signal, cb: (e) => cb(e ? e.code : 'ok') });
      setImmediate(() => ac.abort());
    });
    console.log(name + ' ' + code + ' ' + JSON.stringify(fs.readFileSync('f.txt', 'utf8')));
  }
})();
`;

// A write reads \`signal\`/\`aborted\` before its open (Node after): \`aborted\` throws on its 2nd read.
const writeGetterOrder = `const fs = require('node:fs');
fs.writeFileSync('g.txt', 'old');
let n = 0;
const signal = {
  get aborted() {
    if (++n === 2) throw new Error('getter');
    return false;
  },
};
fs.promises
  .writeFile('g.txt', 'new', { signal })
  .then(
    () => 'ok',
    (e) => e.message,
  )
  .then((r) => console.log('G ' + r + ' reads=' + n + ' ' + JSON.stringify(fs.readFileSync('g.txt', 'utf8'))));
`;

// A read takes its bytes in its one store call, before Node's late reads (Node reads after them):
// the 3rd \`encoding\` read rewrites the file.
const readBeforeLateReads = `const fs = require('node:fs');
fs.writeFileSync('p.txt', 'old');
let k = 0;
const options = {
  get encoding() {
    if (++k === 3) fs.writeFileSync('p.txt', 'new');
    return 'utf8';
  },
};
fs.promises.readFile('p.txt', options).then(
  (v) => console.log('I ' + JSON.stringify(v) + ' reads=' + k),
  (e) => console.log('I ' + e.code + ' reads=' + k),
);
`;

// The callback form: Node's getter throws inside its open callback (uncaught, the process ends).
// `C` comes from the callback, after one more fs round trip: ordered by the operation, not a clock.
const writeGetterOrderCallback = `const fs = require('node:fs');
fs.writeFileSync('g.txt', 'old');
let n = 0;
const signal = {
  get aborted() {
    if (++n === 2) throw new Error('getter');
    return false;
  },
};
fs.writeFile('g.txt', 'new', { signal }, (e) => {
  console.log('cb ' + (e ? e.message : 'ok'));
  fs.readFile('g.txt', 'utf8', (_, v) => console.log('C reads=' + n + ' ' + JSON.stringify(v)));
});
`;

// Node checks before each 512 KiB chunk of an fd read or a write and can stop mid-way; rifty
// checks a fixed number of times and runs the operation whole. A promise write whose \`aborted\`
// is true on its 4th read:
const writeChunks = `const fs = require('node:fs');
const { Buffer } = require('node:buffer');
fs.writeFileSync('w.bin', '');
let n = 0;
const signal = { get aborted() { return ++n === 4; }, reason: 'stop' };
fs.promises.writeFile('w.bin', Buffer.alloc(600 * 1024, 1), { signal }).then(
  () => 'ok',
  (e) => e.code,
).then((r) => console.log('W ' + r + ' size=' + fs.statSync('w.bin').size + ' checks=' + n));
`;

// An fd read whose \`aborted\` is true on its 2nd read (Node keeps the first chunk, the fd's rest unread):
const fdReadChunks = `const fs = require('node:fs');
const { Buffer } = require('node:buffer');
fs.writeFileSync('r.bin', Buffer.alloc(600 * 1024, 1));
const fd = fs.openSync('r.bin', 'r');
let n = 0;
const signal = { get aborted() { return ++n === 2; } };
fs.readFile(fd, { signal }, (e, v) => {
  const rest = fs.readSync(fd, Buffer.alloc(700 * 1024));
  console.log('F ' + (e ? e.code : 'ok ' + v.length) + ' rest=' + rest + ' checks=' + n);
});
`;

// An fd read of an empty file that the first \`aborted\` read grows (Node reads until EOF, checking each chunk):
const fdReadGrows = `const fs = require('node:fs');
const { Buffer } = require('node:buffer');
fs.writeFileSync('g.bin', '');
const fd = fs.openSync('g.bin', 'r');
let n = 0;
const signal = { get aborted() { if (++n === 1) fs.appendFileSync('g.bin', Buffer.alloc(600 * 1024, 1)); return false; } };
fs.readFile(fd, { signal }, (e, v) => console.log('G ' + (e ? e.code : 'ok ' + v.length) + ' checks=' + n));
`;

const writes = (code: string, w: string, a: string) =>
  ['writeFile', 'appendFile', 'promises.writeFile', 'promises.appendFile']
    .map((n) => `${n} ${code} ${JSON.stringify(n.endsWith('writeFile') ? w : a)}\n`)
    .join('');

// Node v24.16.0, 2026-11-29 (PR #494): 900 runs at 16 parallel (load 6→15), then 300 sequential
// (load 15→7). Where Node races, its invariant is asserted; the counts stay here and in
// backlog runtime-js/fs-async-op-io-rounds.
export const tooLate: readonly TooLate[] = [
  {
    // Node: `A ENOENT ABORT_ERR ""` 894/900, 299/300; `A ENOENT ok "new"` (rifty's line) 6/900, 1/300.
    name: 'sibling-rejection',
    case: { code: siblingRejection },
    rifty: 'A ENOENT ok "new"\n',
    node: {
      invariant: {
        text: 'the read is ENOENT; the write is ok with its data or ABORT_ERR with none',
        broken: (stdout) => {
          const m = /^A (\S+) (\S+) (.*)\n$/.exec(stdout);
          if (m === null) return 'one `A` line';
          if (m[1] !== 'ENOENT') return 'the read is ENOENT';
          return writeAgrees(m[2] as string, m[3] as string, 'new')
            ? null
            : 'the write is ok with its data or ABORT_ERR with none';
        },
      },
    },
  },
  {
    // Node: `w=ok r1=ok r2=ok "new"` 896/900, 300/300; `w=ABORT_ERR r1=ok r2=ok ""` 3/900;
    // `w=ok r1=ok r2=ABORT_ERR "new"` (rifty's line) 1/900. Review round 3: 895/4/1 of 900, 295/3/2.
    name: 'sibling-callback',
    case: { code: siblingCallback },
    rifty: 'B w=ok r1=ok r2=ABORT_ERR "new"\n',
    node: {
      invariant: {
        text: 'r1 is ok; the write is ok with its data or ABORT_ERR with none; r2 is ok or ABORT_ERR',
        broken: (stdout) => {
          const m = /^B w=(\S+) r1=(\S+) r2=(\S+) (.*)\n$/.exec(stdout);
          if (m === null) return 'one `B` line';
          if (m[2] !== 'ok') return 'r1 is ok';
          if (!writeAgrees(m[1] as string, m[4] as string, 'new'))
            return 'the write is ok with its data or ABORT_ERR with none';
          return m[3] === 'ok' || m[3] === 'ABORT_ERR' ? null : 'r2 is ok or ABORT_ERR';
        },
      },
    },
  },
  {
    // Node: `S2 ok "" next=6` 900/900, 300/300.
    name: 'fd-read-immediate',
    case: { code: fdReadImmediate },
    rifty: 'S2 ok "abcdef" next=0\n',
    node: {
      holds: 'the fd is not read: its next read gets all 6 bytes',
      line: 'S2 ok "" next=6\n',
    },
  },
  {
    // Node: `ABORT_ERR`, `w` "", `a` "old", each 900/900, 300/300.
    name: 'write-immediate',
    case: { code: writeImmediate },
    rifty: writes('ok', 'new', 'old+'),
    node: { holds: 'no data is written', line: writes('ABORT_ERR', '', 'old') },
  },
  {
    // Node: `G getter reads=2 ""` 900/900, 300/300.
    name: 'write-getter-order',
    case: { code: writeGetterOrder },
    rifty: 'G getter reads=2 "old"\n',
    node: { holds: 'the getter throws after the open', line: 'G getter reads=2 ""\n' },
  },
  {
    // Node: `I "new" reads=3` 900/900 at 16 parallel (load 9→16), 300/300 sequential (load 14→10).
    name: 'read-before-late-reads',
    case: { code: readBeforeLateReads },
    rifty: 'I "old" reads=3\n',
    node: { holds: 'the file is read after the late reads', line: 'I "new" reads=3\n' },
  },
  {
    // Node: no stdout, exit 1 (the getter's error, uncaught) — deterministic.
    name: 'write-getter-order-callback',
    case: { code: writeGetterOrderCallback },
    rifty: 'cb getter\nC reads=2 "old"\n',
    node: { holds: "the getter's error ends the process before the callback", line: '', exit: 1 },
  },
  {
    // Node: `W ABORT_ERR size=524288 checks=4` 900/900 at 16 parallel (load 9→16), 300/300 sequential (load 14→10).
    name: 'write-chunks',
    case: { code: writeChunks },
    rifty: 'W ok size=614400 checks=3\n',
    node: { holds: 'it stops after its first chunk', line: 'W ABORT_ERR size=524288 checks=4\n' },
  },
  {
    // Node: `F ok 524288 rest=90112 checks=2` 900/900 at 16 parallel (load 9→16), 300/300 sequential (load 14→10).
    name: 'fd-read-chunks',
    case: { code: fdReadChunks },
    rifty: 'F ok 614400 rest=0 checks=1\n',
    node: { holds: 'it stops after its first chunk', line: 'F ok 524288 rest=90112 checks=2\n' },
  },
  {
    // Node: `G ok 614400 checks=11` 900/900 at 16 parallel (load 9→16), 300/300 sequential (load 14→10).
    name: 'fd-read-grows',
    case: { code: fdReadGrows },
    rifty: 'G ok 614400 checks=1\n',
    node: { holds: 'a check before each chunk', line: 'G ok 614400 checks=11\n' },
  },
];
