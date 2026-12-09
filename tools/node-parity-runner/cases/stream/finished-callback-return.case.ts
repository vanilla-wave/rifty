import type { ParityCase } from '../../src/types.ts';

/**
 * Callback `finished(stream, cb)` returns Node's cleanup: called, it detaches the listeners and the
 * callback never runs; not called, the callback runs once. `null` options are no options.
 */
const c: ParityCase = {
  code: `
    const { finished, PassThrough } = require('node:stream');
    const kept = new PassThrough();
    const ret = finished(kept, function () { console.log('kept cb', arguments.length); });
    console.log('returns', typeof ret);
    const dropped = new PassThrough();
    const cleanup = finished(dropped, () => console.log('dropped cb ran'));
    cleanup();
    const nulled = new PassThrough();
    finished(nulled, null, function () { console.log('null options cb', arguments.length); });
    for (const s of [kept, dropped, nulled]) s.resume().end('x');
    setTimeout(() => console.log('end'), 20);
  `,
};

export default c;
