// Which thread a preload runs in: a kernel thread carries the runner's `nodeCliEvalVfsAudit`.
const { workerData } = require('node:worker_threads');
module.exports =
  workerData !== null && typeof workerData === 'object' && 'nodeCliEvalVfsAudit' in workerData
    ? 'kernel'
    : 'other';
