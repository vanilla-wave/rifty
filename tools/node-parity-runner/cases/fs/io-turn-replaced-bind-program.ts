/**
 * A throw while an fs call schedules its turn: a guest's throwing `Function.prototype.bind`, read by
 * `setImmediate`'s keepalive (its lazily made state). `ioTurn` must leave no process-end step behind
 * (was: one reading its turn before initialisation — `ReferenceError: Cannot access 'turn' before
 * initialization` at exit, exit 1). The callback reads the file as Node's: the keepalive state is
 * made at load since PR #485 (was the guest's error, `cb bind replaced`).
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
