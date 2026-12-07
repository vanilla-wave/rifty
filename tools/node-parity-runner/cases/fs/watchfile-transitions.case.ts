import type { ParityCase } from '../../src/types.ts';

/**
 * `fs.watchFile` existence/kind transitions (review 2026-07-05 handoff #4,
 * probed against Node v24): a MISSING target invokes the listener ONCE with
 * all-zero curr AND prev; creation fires curr=real/prev=zeros; deletion fires
 * curr=zeros; a file→directory swap fires with the kind flipped. Mutations are
 * same-tick so the poll timer can never observe an intermediate state.
 * Each step waits for the listener's next call, not a window: a stalled poll
 * comes late, never different. Then a quiet window of several polls with
 * nothing changed: the printed count is the calls since the step began, 1 on a
 * correct watcher however late the polls come; a watcher that reports an
 * unchanged stat (a second "missing" call) adds calls. A late window only lets
 * more polls through. The swap target starts missing: its first two calls
 * (missing, created) are the baseline the swap is compared against, which an
 * existing file's silent first poll would leave to a timer.
 */
const c: ParityCase = {
  cwd: '/app',
  setup: { files: { 'app/keep.txt': 'k' } },
  code: `
    const fs = require('node:fs');
    // timers/promises: keepalive-counted on the rifty side (harness drain caps at 1s).
    const { setTimeout: sleep } = require('node:timers/promises');
    const shape = (s) => 'file=' + s.isFile() + ' dir=' + s.isDirectory() +
      ' size0=' + (s.size === 0) + ' mtime0=' + (Number(s.mtimeMs ?? s.mtime) === 0);
    const watch = (file) => {
      const calls = [];
      const waiters = [];
      fs.watchFile(file, { interval: 30 }, (curr, prev) => {
        calls.push([curr, prev]);
        for (const wake of waiters.splice(0)) wake();
      });
      // The n-th call, then (settle) the calls since it began once ~3 polls had nothing to report.
      const call = async (n, settle = true) => {
        while (calls.length < n) await new Promise((r) => waiters.push(r));
        if (settle) await sleep(100);
        return [calls.length - n + 1, calls[n - 1]];
      };
      return call;
    };
    const both = ([count, [curr, prev]]) => count + ' ' + shape(curr) + ' | prev ' + shape(prev);

    (async () => {
      const ghost = watch('ghost.txt');
      console.log('missing-at-start:', both(await ghost(1)));
      fs.writeFileSync('ghost.txt', 'created');
      console.log('created:', both(await ghost(2)));
      fs.unlinkSync('ghost.txt');
      console.log('deleted:', both(await ghost(3)));
      fs.unwatchFile('ghost.txt');

      const swap = watch('swap');
      await swap(1, false);
      fs.writeFileSync('swap', 'f');
      await swap(2, false);
      fs.unlinkSync('swap');
      fs.mkdirSync('swap');
      const [count, [curr, prev]] = await swap(3);
      console.log('file-to-dir:', count, 'prevFile=' + prev.isFile() + ' currDir=' + curr.isDirectory());
      fs.unwatchFile('swap');
    })();
  `,
};

export default c;
