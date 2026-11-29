/**
 * Guard, declared (unit 7's Acceptance 5a, PR #492; manager 2026-11-29): `signal` of
 * `fs.readFile`/`writeFile`/`appendFile` and their `fs.promises` forms is not honoured yet on any
 * host — an aborted signal and the operation completes. Node's line next to rifty's; red when
 * PR #492 lands (then this file goes).
 */
import type { ParityCase } from '../../src/types.ts';

export const fsSignalIgnored: ParityCase = {
  code: `const fs = require('node:fs');
const apis = [
  ['readFile', (o, cb) => fs.readFile('f.txt', o, cb)],
  ['writeFile', (o, cb) => fs.writeFile('f.txt', 'new', o, cb)],
  ['appendFile', (o, cb) => fs.appendFile('f.txt', '+', o, cb)],
  ['promises.readFile', (o, cb) => fs.promises.readFile('f.txt', o).then((v) => cb(null, v), cb)],
  ['promises.writeFile', (o, cb) => fs.promises.writeFile('f.txt', 'new', o).then((v) => cb(null, v), cb)],
  ['promises.appendFile', (o, cb) => fs.promises.appendFile('f.txt', '+', o).then((v) => cb(null, v), cb)],
];
(async () => {
  for (const [name, run] of apis) {
    fs.writeFileSync('f.txt', 'old');
    const outcome = await new Promise((resolve) =>
      run({ encoding: 'utf8', signal: AbortSignal.abort() }, (e, v) =>
        resolve(e ? e.code : 'ok' + (v === undefined ? '' : ' ' + JSON.stringify(v))),
      ),
    );
    console.log(name + ' aborted signal: ' + outcome + ' file=' + JSON.stringify(fs.readFileSync('f.txt', 'utf8')));
  }
})();
`,
};

const rows = (outcomes: readonly string[]) =>
  [
    'readFile',
    'writeFile',
    'appendFile',
    'promises.readFile',
    'promises.writeFile',
    'promises.appendFile',
  ]
    .map((name, i) => `${name} aborted signal: ${outcomes[i]}\n`)
    .join('');

export const fsSignalIgnoredNode = rows([
  'ABORT_ERR file="old"',
  'ABORT_ERR file="old"',
  'ABORT_ERR file="old"',
  'ABORT_ERR file="old"',
  'ABORT_ERR file="old"',
  'ABORT_ERR file="old"',
]);

export const fsSignalIgnoredRifty = rows([
  'ok "old" file="old"',
  'ok file="new"',
  'ok file="old+"',
  'ok "old" file="old"',
  'ok file="new"',
  'ok file="old+"',
]);
