import type { ParityCase } from '../../src/types.ts';

/**
 * An `exec` line that has ended leaves no process under its caller (nodemon's
 * `exec('ps')` at load, pstree.remy): the next
 * `ps -A -o ppid,pid` lists only the caller's live children. Read in a `node`
 * child: its `process.pid` is rifty's on both sides.
 */
const program = `
const cp = require('node:child_process');
const run = (line) => new Promise((resolve) => cp.exec(line, (e) => resolve(e ? e.code : 0)));
(async () => {
  const codes = [await run('ps'), await run('true'), await run('ps')];
  const ps = cp.spawn('ps', ['-A', '-o', 'ppid,pid']);
  let out = '';
  ps.stdout.on('data', (c) => { out += c; });
  ps.on('close', () => {
    const mine = out.trim().split('\\n').slice(1).map((l) => l.trim().split(/\\s+/).map(Number))
      .filter(([ppid, pid]) => ppid === process.pid && pid !== ps.pid);
    console.log('codes', codes.join(','), 'children-left', mine.length);
  });
})();
`;

export default {
  code: `
require('node:child_process').spawn('node', ['-e', ${JSON.stringify(program)}], { stdio: 'inherit' });
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
} satisfies ParityCase;
