/**
 * Node's side of `fs-signal.fault.test.ts` (declared, backlog
 * runtime-js/fs-async-op-io-rounds): a read that fails, or loses its file, after Node's open.
 * - unlink: another party unlinks a 3 MiB file once Node has read a chunk of it. The unlink runs inside
 *   the signal's `aborted` getter, which Node reads before each chunk (callback: its 3rd read, one
 *   chunk read; promise: its 6th, two chunks), so no calling context races the open; the getter says
 *   `true` from then on when the row aborts.
 * - EIO: `/proc/self/mem` (Linux): its open succeeds, its read fails; aborted in the tick of the call.
 */
export const readFailureAfterOpen = `const fs = require('node:fs');
const code = (e, v) => (e ? e.code : 'ok ' + v.length);
const callback = (path, signal) => new Promise((resolve) => fs.readFile(path, { signal }, (e, v) => resolve(code(e, v))));
const promise = (path, signal) => fs.promises.readFile(path, { signal }).then((v) => code(null, v), (e) => code(e));
async function unlink(read, at, aborts) {
  fs.writeFileSync('big.bin', Buffer.alloc(3 * 1024 * 1024));
  let reads = 0;
  const signal = { get aborted() {
    if (++reads === at) fs.unlinkSync('big.bin');
    return aborts && reads >= at;
  } };
  const result = await read('big.bin', signal);
  return result + ' ' + (reads >= at ? 'unlinked' : 'not unlinked');
}
async function eio(read, aborts) {
  const ac = new AbortController();
  const pending = read('/proc/self/mem', ac.signal);
  if (aborts) ac.abort();
  return pending;
}
(async () => {
  for (const [name, read, at] of [['callback', callback, 3], ['promise', promise, 6]]) {
    console.log(name + ' unlink live ' + (await unlink(read, at, false)));
    console.log(name + ' unlink aborted ' + (await unlink(read, at, true)));
    console.log(name + ' EIO live ' + (await eio(read, false)));
    console.log(name + ' EIO aborted ' + (await eio(read, true)));
  }
})();
`;

/**
 * Node v24.16.0, WSL2 Linux x64, sequential, 100 of 100 runs of the program from each of: the main
 * module, a timer, an immediate, an `fs.stat` callback (2026-11-30, 1-minute load about 6).
 */
export const readFailureAfterOpenNode = ['callback', 'promise']
  .map(
    (form) =>
      `${form} unlink live ok 3145728 unlinked\n${form} unlink aborted ABORT_ERR unlinked\n` +
      `${form} EIO live EIO\n${form} EIO aborted ABORT_ERR\n`,
  )
  .join('');
