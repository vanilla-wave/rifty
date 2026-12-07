import type { ParityCase } from '../../src/types.ts';

/**
 * `Readable.prototype.wrap(legacyStream)` adapts a legacy (streams1) `'data'`/
 * `'end'` emitter: the wrapping Readable emits the legacy chunks and `wrap`
 * returns the Readable. Asserted head-to-head against real Node. Printed on the
 * wrapping Readable's 'end' (forwarded from the legacy one), not after a second
 * timer: two timers' order is no fact on every host (the isolate guest arms each
 * by its own host call).
 */
const c: ParityCase = {
  code: `
    const { Readable } = require('node:stream');
    const { EventEmitter } = require('node:events');
    (async () => {
      class Legacy extends EventEmitter {
        pause() { this.paused = true; }
        resume() { this.paused = false; }
      }
      const legacy = new Legacy();
      const r = new Readable({ objectMode: true, read() {} });
      const ret = r.wrap(legacy);
      console.log('returns-readable:' + (ret === r));
      const out = [];
      r.on('data', (c) => out.push(c));
      const ended = new Promise((res) => r.on('end', res));
      setTimeout(() => { legacy.emit('data', 'L1'); legacy.emit('data', 'L2'); legacy.emit('end'); }, 5);
      await ended;
      console.log('data:' + JSON.stringify(out));
    })();
  `,
};

export default c;
