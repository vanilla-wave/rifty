import type { ParityCase } from '../../src/types.ts';

/**
 * `fs.watchFile` existence/kind transitions (review 2026-07-05 handoff #4,
 * probed against Node v24): a MISSING target invokes the listener ONCE with
 * all-zero curr AND prev; creation fires curr=real/prev=zeros; deletion fires
 * curr=zeros; a file→directory swap fires with the kind flipped. Mutations are
 * same-tick so the poll timer can never observe an intermediate state.
 * Each step waits for the listener's next call, not a window: a stalled poll
 * comes late, never different. Call k is printed as the k-th transition, so a
 * second "missing" call (or any spurious one) shows as the wrong shape in the
 * next line. The swap target starts missing: its first two calls (missing,
 * created) are the baseline the swap is compared against, which an existing
 * file's silent first poll would leave to a timer.
 */
const c: ParityCase = {
  cwd: '/app',
  setup: { files: { 'app/keep.txt': 'k' } },
  code: `
    const fs = require('node:fs');
    const shape = (s) => 'file=' + s.isFile() + ' dir=' + s.isDirectory() +
      ' size0=' + (s.size === 0) + ' mtime0=' + (Number(s.mtimeMs ?? s.mtime) === 0);
    const watch = (file) => {
      const calls = [];
      const waiters = [];
      fs.watchFile(file, { interval: 30 }, (curr, prev) => {
        calls.push([curr, prev]);
        for (const wake of waiters.splice(0)) wake();
      });
      const call = async (n) => {
        while (calls.length < n) await new Promise((r) => waiters.push(r));
        return calls[n - 1];
      };
      return call;
    };
    const both = ([curr, prev]) => shape(curr) + ' | prev ' + shape(prev);

    (async () => {
      const ghost = watch('ghost.txt');
      console.log('missing-at-start:', both(await ghost(1)));
      fs.writeFileSync('ghost.txt', 'created');
      console.log('created:', both(await ghost(2)));
      fs.unlinkSync('ghost.txt');
      console.log('deleted:', both(await ghost(3)));
      fs.unwatchFile('ghost.txt');

      const swap = watch('swap');
      await swap(1);
      fs.writeFileSync('swap', 'f');
      await swap(2);
      fs.unlinkSync('swap');
      fs.mkdirSync('swap');
      const [curr, prev] = await swap(3);
      console.log('file-to-dir:', 'prevFile=' + prev.isFile() + ' currDir=' + curr.isDirectory());
      fs.unwatchFile('swap');
    })();
  `,
};

export default c;
