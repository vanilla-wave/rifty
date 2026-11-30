/**
 * A throw while an fs call schedules its turn. `ioTurn` must leave no process-end step behind (was:
 * one reading its turn before initialisation — `ReferenceError: Cannot access 'turn' before
 * initialization` at exit, exit 1; PR #472).
 * - `replacedMapSet` is that fault row: a guest's throwing `Map.prototype.set`, read by
 *   `setImmediate`'s queue (`timers.ts`), throws while the turn is scheduled. Declared: the callback
 *   gets the guest's error where Node reads the file
 *   (backlog runtime-js/post-guest-paths-use-replaceable-intrinsics).
 * - `replacedBind`: a throwing `Function.prototype.bind` around the same call. It was read by the
 *   keepalive's lazily made state (the callback got the guest's error); since PR #485 the state is
 *   made at load, nothing reads it, and the callback reads the file as Node's.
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

export const replacedMapSet: ParityCase = {
  patchesSharedRealm: true,
  code: `const fs = require('node:fs');
fs.writeFileSync('a.txt', 'abc');
const set = Map.prototype.set;
Map.prototype.set = function () { throw new Error('set replaced'); };
try {
  fs.readFile('a.txt', 'utf8', (e, v) => console.log('cb ' + (e ? e.message : v)));
} finally {
  Map.prototype.set = set;
}
process.on('exit', (code) => console.log('exit ' + code));
`,
};

export const replacedMapSetNode = 'cb abc\nexit 0\n';
/** rifty (the callback's row declared); the in-process runner emits no 'exit'. */
export const replacedMapSetRifty = 'cb set replaced\nexit 0\n';
