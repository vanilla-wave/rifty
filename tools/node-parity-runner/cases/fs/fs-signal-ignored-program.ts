/**
 * Guard, declared (unit 7's Acceptance 5a, PR #492; manager 2026-11-29): `signal` of
 * `fs.readFile`/`writeFile`/`appendFile` and their `fs.promises` forms is not honoured yet on any
 * host — an aborted signal and the operation completes; an object without `aborted` is accepted (Node
 * refuses it). Node's line next to rifty's (asserted in-process and on the isolate,
 * `fsSignalIgnoredNode`); red when PR #492 lands (then this file goes).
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
  // An object without \`aborted\`: Node's validateAbortSignal refuses it; rifty checks only its type.
  for (const [name, run] of apis) {
    fs.writeFileSync('f.txt', 'old');
    const outcome = await new Promise((resolve) => {
      try {
        run({ encoding: 'utf8', signal: {} }, (e, v) =>
          resolve(e ? e.code : 'ok' + (v === undefined ? '' : ' ' + JSON.stringify(v))),
        );
      } catch (e) {
        resolve('threw ' + e.code);
      }
    });
    console.log(name + ' signal {}: ' + outcome + ' file=' + JSON.stringify(fs.readFileSync('f.txt', 'utf8')));
  }
})();
`,
};

/** Node v24.16.0. */
export const fsSignalIgnoredNode =
  'readFile aborted signal: ABORT_ERR file="old"\nwriteFile aborted signal: ABORT_ERR file="old"\nappendFile aborted signal: ABORT_ERR file="old"\npromises.readFile aborted signal: ABORT_ERR file="old"\npromises.writeFile aborted signal: ABORT_ERR file="old"\npromises.appendFile aborted signal: ABORT_ERR file="old"\nreadFile signal {}: threw ERR_INVALID_ARG_TYPE file="old"\nwriteFile signal {}: threw ERR_INVALID_ARG_TYPE file="old"\nappendFile signal {}: threw ERR_INVALID_ARG_TYPE file="old"\npromises.readFile signal {}: ERR_INVALID_ARG_TYPE file="old"\npromises.writeFile signal {}: ERR_INVALID_ARG_TYPE file="old"\npromises.appendFile signal {}: ERR_INVALID_ARG_TYPE file="old"\n';

/** rifty, every host. */
export const fsSignalIgnoredRifty =
  'readFile aborted signal: ok "old" file="old"\nwriteFile aborted signal: ok file="new"\nappendFile aborted signal: ok file="old+"\npromises.readFile aborted signal: ok "old" file="old"\npromises.writeFile aborted signal: ok file="new"\npromises.appendFile aborted signal: ok file="old+"\nreadFile signal {}: ok "old" file="old"\nwriteFile signal {}: ok file="new"\nappendFile signal {}: ok file="old+"\npromises.readFile signal {}: ok "old" file="old"\npromises.writeFile signal {}: ok file="new"\npromises.appendFile signal {}: ok file="old+"\n';
