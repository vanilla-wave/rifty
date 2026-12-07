import type { ParityCase } from '../../src/types.ts';

/**
 * `map(fn, { concurrency: 2 })` over `[1,2,3,4]` runs two items at once and keeps
 * OUTPUT in INPUT order (`[10,20,30,40]`). Concurrency proved by cause, not by a
 * clock (#623: two timers 4 ms apart reordered under CI load, on real Node too):
 * item 1 waits on a gate only item 2 opens. A host that runs items one at a time
 * never starts item 2, item 1 never settles, the loop drains with nothing pending
 * and the `exit` line reports the stall instead of the result lines.
 * Completion order is causal: 2 (opens the gate), 1, then 3 and 4 as slots free.
 */
const c: ParityCase = {
  code: `
    const { Readable } = require('node:stream');
    let open;
    const gate = new Promise((r) => { open = r; });
    const completion = [];
    let done = false;
    process.on('exit', () => {
      if (!done) console.log('stalled: item 1 waits for item 2, which never ran; completion:' + JSON.stringify(completion));
    });
    (async () => {
      const out = await Readable.from([1, 2, 3, 4]).map(async (x) => {
        if (x === 1) await gate;
        completion.push(x);
        if (x === 2) open();
        return x * 10;
      }, { concurrency: 2 }).toArray();
      done = true;
      console.log('out:' + JSON.stringify(out));
      console.log('completion:' + JSON.stringify(completion));
    })();
  `,
  expected: 'out:[10,20,30,40]\ncompletion:[2,1,3,4]\n',
};

export default c;
