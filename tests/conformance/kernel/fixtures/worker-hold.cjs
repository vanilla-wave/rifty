// Holds a real Worker at the point it is loaded (a `--require` preload: before
// 'online'; an entry: after it) until the parent opens `workerData.hold`.
// Cell 1 = reached (parent waits on it), cell 0 = released. `workerData.announce`: posts
// `{ type: 'held' }` first (a preload's message then precedes 'online', which waits on the release).
const { parentPort, workerData } = require('node:worker_threads');

const hold = new Int32Array(workerData.hold);
if (workerData.announce === true) parentPort.postMessage({ type: 'held' });
Atomics.store(hold, 1, 1);
Atomics.notify(hold, 1);
while (Atomics.load(hold, 0) === 0) Atomics.wait(hold, 0, 0);
