/**
 * A throw while an fs call schedules its turn: a guest's throwing `Function.prototype.bind`, read by
 * `setImmediate`'s keepalive (its lazily made state). `ioTurn` must leave no process-end step behind
 * (was: one reading its turn before initialisation — `ReferenceError: Cannot access 'turn' before
 * initialization` at exit, exit 1). Declared: the callback gets the guest's error where Node reads
 * the file (backlog runtime-js/post-guest-paths-use-replaceable-intrinsics).
 */
import type { ParityCase } from '../../src/types.ts';

export const replacedBind: ParityCase = {
  patchesSharedRealm: true,
  code: `const fs = require('node:fs');
fs.writeFileSync('a.txt', 'abc');
const bind = Function.prototype.bind;
Function.prototype.bind = function () { throw new Error('bind replaced'); };
try {
  fs.readFile('a.txt', 'utf8', (e, v) => console.log('cb ' + (e ? e.message : v)));
} finally {
  Function.prototype.bind = bind;
}
process.on('exit', (code) => console.log('exit ' + code));
`,
};

export const replacedBindNode = 'cb abc\nexit 0\n';
/** rifty with the fix (the callback's row declared); the in-process runner emits no 'exit'. */
export const replacedBindRifty = 'cb bind replaced\nexit 0\n';
