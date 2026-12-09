import type { ParityCase } from '../../src/types.ts';

/**
 * Node's `getValidatedFd` on every fd member, sync and callback: a non-number, a fraction, a negative (a closed
 * `FileHandle`'s -1) or an fd past int32 throws at the call, before a callback; `-0` is fd 0; `writevSync`
 * of no buffers returns before the fd is looked at.
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const cb = () => console.log('callback called');
const calls = {
  closeSync: (f) => fs.closeSync(f), close: (f) => fs.close(f, cb),
  readSync: (f) => fs.readSync(f, Buffer.alloc(1)), read: (f) => fs.read(f, Buffer.alloc(1), 0, 1, null, cb),
  writeSync: (f) => fs.writeSync(f, 'a'), write: (f) => fs.write(f, 'a', cb),
  fstatSync: (f) => fs.fstatSync(f), fstat: (f) => fs.fstat(f, cb),
  ftruncateSync: (f) => fs.ftruncateSync(f), ftruncate: (f) => fs.ftruncate(f, cb),
  futimesSync: (f) => fs.futimesSync(f, 1, 1), futimes: (f) => fs.futimes(f, 1, 1, cb),
  fsyncSync: (f) => fs.fsyncSync(f), fsync: (f) => fs.fsync(f, cb),
  fdatasyncSync: (f) => fs.fdatasyncSync(f), fdatasync: (f) => fs.fdatasync(f, cb),
  readvSync: (f) => fs.readvSync(f, []), readv: (f) => fs.readv(f, [], cb),
  writevSync: (f) => fs.writevSync(f, []), writev: (f) => fs.writev(f, [], cb),
};
for (const v of [-1, 'x', 1.5, 2 ** 31]) {
  for (const [n, call] of Object.entries(calls)) {
    try { console.log(String(v), n, 'returned', call(v)); }
    catch (e) { console.log(String(v), n, e.constructor.name, e.code, e.message); }
  }
}
fs.writeFileSync('f', 'abc');
const fd = fs.openSync('f', 'r');
console.log('-0', fs.fstatSync(-0).isFile !== undefined);
fs.closeSync(fd);
`,
};

export default c;
