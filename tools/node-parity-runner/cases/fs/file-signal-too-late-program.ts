/**
 * Declared (backlog runtime-js/fs-async-op-io-rounds): an abort that arrives after an fs
 * operation's first host turn — from an immediate or a sibling fs completion — is too late in rifty:
 * a write completes `ok` with its data, a caller's-fd read delivers its bytes, a path read is
 * `ABORT_ERR` (its completion check). Node, whose open is its own round trip, stops there
 * (`ABORT_ERR`, the open alone) or has already finished. Each program prints Node's outcome in
 * `node` and rifty's in `rifty`; the rows go red when rounds are modelled. Node v24.16.0: each `node`
 * output 300/300 (sequential runs; the review measured A 299/300 at 16 parallel).
 */
import type { ParityCase } from '../../src/types.ts';

export type TooLate = {
  readonly name: string;
  readonly case: ParityCase;
  readonly node: string;
  readonly rifty: string;
};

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

const writes = (code: string, w: string, a: string) =>
  ['writeFile', 'appendFile', 'promises.writeFile', 'promises.appendFile']
    .map((n) => `${n} ${code} ${JSON.stringify(n.endsWith('writeFile') ? w : a)}\n`)
    .join('');

export const tooLate: readonly TooLate[] = [
  {
    name: 'sibling-rejection',
    case: { code: siblingRejection },
    node: 'A ENOENT ABORT_ERR ""\n',
    rifty: 'A ENOENT ok "new"\n',
  },
  {
    name: 'sibling-callback',
    case: { code: siblingCallback },
    node: 'B w=ok r1=ok r2=ok "new"\n',
    rifty: 'B w=ok r1=ok r2=ABORT_ERR "new"\n',
  },
  {
    name: 'fd-read-immediate',
    case: { code: fdReadImmediate },
    node: 'S2 ok "" next=6\n',
    rifty: 'S2 ok "abcdef" next=0\n',
  },
  {
    name: 'write-immediate',
    case: { code: writeImmediate },
    node: writes('ABORT_ERR', '', 'old'),
    rifty: writes('ok', 'new', 'old+'),
  },
];
