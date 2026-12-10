import type { ParityCase } from '../../src/types.ts';

/**
 * A process `sh -c` starts is sh's child, not the caller's: an unref'd sh
 * child lets the caller end while its line still runs (`'exit'` never comes).
 */
export default {
  code: `
const cp = require('node:child_process');
const sh = cp.spawn('sh', ['-c', 'node -e "setTimeout(() => {}, 6000)"'], { stdio: 'ignore' });
sh.unref();
sh.on('exit', (code, signal) => console.log('sh-exit', code, signal));
setTimeout(() => console.log('caller-done'), 1000);
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
} satisfies ParityCase;
