import type { ParityCase } from '../../src/types.ts';

/**
 * Callback `pipeline(...streams, cb)` returns the last stream (undici chains `.on` on it; probe
 * pipeline.mjs), for two and for many streams, and calls `cb` with Node's arguments on success
 * and on error. The promise form (`stream/promises`) still returns a Promise. One pipeline at a
 * time: the order between concurrent pipelines is the old core's (node-streams unit 8c-b).
 */
const c: ParityCase = {
  code: `
    const { pipeline, PassThrough, Readable, Writable } = require('node:stream');
    const kinds = (args) => JSON.stringify([...args].map((a) => a === undefined ? 'undef' : a === null ? 'null' : a instanceof Error ? 'Error:' + a.message : typeof a));
    (async () => {
      await new Promise((done) => {
        const p1 = new PassThrough();
        const p2 = new PassThrough();
        const ret = pipeline(Readable.from(['a', 'b']), p1, p2, function () {
          console.log('many cb', arguments.length, kinds(arguments));
          done();
        });
        console.log('many returns last', ret === p2);
        ret.on('data', (d) => console.log('data', String(d)));
      });
      await new Promise((done) => {
        const sink = new Writable({ write(_c, _e, cb) { cb(); } });
        const ret = pipeline(Readable.from(['x']), sink, function () {
          console.log('two cb', arguments.length, kinds(arguments));
          done();
        });
        console.log('two returns last', ret === sink);
      });
      await new Promise((done) => {
        const last = new PassThrough();
        const ret = pipeline(new Readable({ read() { this.destroy(new Error('boom')); } }), last, function () {
          console.log('error cb', arguments.length, kinds(arguments));
          done();
        });
        console.log('error returns last', ret === last);
        ret.resume();
      });
      const promised = require('node:stream/promises').pipeline(Readable.from(['y']), new PassThrough().resume());
      console.log('promise form', Object.prototype.toString.call(promised));
      console.log('promise resolved', await promised);
    })();
  `,
};

export default c;
