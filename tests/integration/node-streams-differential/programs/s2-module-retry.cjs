// A core module loaded lazily whose evaluation throws is evaluated again by the next `require`
// (Node's `compileForInternalLoader`: `loading` cleared in `finally`). Here `buffer.Buffer` throws once,
// read when `Readable.toWeb` first loads `internal/webstreams/adapters` (PR #471 review round 5, S2).
const buffer = require('node:buffer');
const { Readable } = require('node:stream');

const own = Object.getOwnPropertyDescriptor(buffer, 'Buffer');
let reads = 0;
Object.defineProperty(buffer, 'Buffer', {
  configurable: true,
  enumerable: own.enumerable,
  get() {
    if (reads++ === 0) throw new Error('buffer.Buffer once');
    return own.value ?? own.get.call(buffer);
  },
});
for (const n of ['first', 'second', 'third']) {
  let v;
  try {
    v = Readable.toWeb(Readable.from(['a']))?.constructor?.name;
  } catch (e) {
    v = `threw ${e.message}`;
  }
  console.log(`Readable.toWeb, ${n} => ${v}`);
}
console.log(`reads of buffer.Buffer => ${reads > 0}`);
