// Holds a real Worker at the point it is loaded (a `--require` preload: before
// 'online'; an entry: after it) until the parent opens `workerData.hold`.
// Cell 1 = reached (parent waits on it), cell 0 = released.
const { workerData } = require('node:worker_threads');

const hold = new Int32Array(workerData.hold);
Atomics.store(hold, 1, 1);
Atomics.notify(hold, 1);
while (Atomics.load(hold, 0) === 0) Atomics.wait(hold, 0, 0);
