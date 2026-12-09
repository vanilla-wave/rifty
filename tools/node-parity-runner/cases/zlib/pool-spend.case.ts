import type { ParityCase } from '../../src/types.ts';

/**
 * A one-shot zlib result and the Buffer pool (`lib/zlib.js` `zlibBufferOnEnd`): the engine writes into
 * `Buffer.allocUnsafe(chunkSize)` stores; one chunk is a view of its store (16 KiB by default: never the pool),
 * several are `Buffer.concat` — a zlib/gzip header is a chunk of its own, so a small `deflate`/`gzip` result is
 * a pool slice; a `chunkSize` under half a pool makes the stores slices too.
 */
const c: ParityCase = {
  code: `
    const zlib = require('node:zlib');
    const { Buffer } = require('node:buffer');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    const deflated = Buffer.from('789ccb48cdc9c90700062c0215', 'hex');
    const big = Buffer.alloc(20000, 97);
    let last = Buffer.allocUnsafe(1).byteOffset;
    // Node checks \`chunkSize\` before taking the engine's store, the callback after.
    const throwing = [
      ['chunkSize 10', () => zlib.deflate(Buffer.from('a'), { chunkSize: 10 }, () => {})],
      ['chunkSize string', () => zlib.deflate(Buffer.from('a'), { chunkSize: '64' }, () => {})],
      ['chunkSize Infinity', () => zlib.inflate(deflated, { chunkSize: Infinity }, () => {})],
      ['no callback, chunkSize 64', () => zlib.deflate(Buffer.from('a'), { chunkSize: 64 })],
    ];
    for (const [name, call] of throwing) {
      try {
        call();
        console.log(name, 'did not throw');
      } catch (error) {
        const at = Buffer.allocUnsafe(1).byteOffset;
        console.log(name, error.name, error.code, error.message, 'spends', at - last - 8);
        last = at;
      }
    }
    const steps = [
      ['inflate chunkSize NaN', (cb) => zlib.inflate(deflated, { chunkSize: NaN }, cb)],
      ['deflate', (cb) => zlib.deflate(Buffer.from('hello'), cb)],
      ['gzip string', (cb) => zlib.gzip('abc', cb)],
      ['deflateRaw', (cb) => zlib.deflateRaw(Buffer.from('abc'), cb)],
      ['inflate', (cb) => zlib.inflate(deflated, cb)],
      ['inflateRaw empty', (cb) => zlib.inflateRaw(Buffer.from('0300', 'hex'), cb)],
      ['deflate big', (cb) => zlib.deflate(big, cb)],
      ['inflate chunkSize 64', (cb) => zlib.inflate(deflated, { chunkSize: 64 }, cb)],
      ['deflate chunkSize 1024', (cb) => zlib.deflate(Buffer.from('hello'), { chunkSize: 1024 }, cb)],
    ];
    // A timer holds the loop between the calls (rifty's in-process zlib work does not).
    const hold = setInterval(() => {}, 1000);
    const run = (i) => {
      if (i === steps.length) return clearInterval(hold);
      steps[i][1]((error, r) => {
        const at = Buffer.allocUnsafe(1).byteOffset;
        console.log(steps[i][0], error ? error.message : [r.length, r.byteOffset, r.buffer.byteLength].join(' '), 'spends', at - last - 8);
        last = at;
        run(i + 1);
      });
    };
    run(0);
  `,
};

export default c;
