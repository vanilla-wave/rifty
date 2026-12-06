// Every one-shot pair, `*Sync`, callback and util.promisify, on empty, tiny and multi-megabyte inputs
// of every input type, and deflateSync at every level.
const util = require('node:util');
const zlib = require('node:zlib');
const { sha, err, text, noise } = require('./lib.js');

const PAIRS = [
  ['deflate', 'inflate'],
  ['gzip', 'gunzip'],
  ['deflateRaw', 'inflateRaw'],
  ['gzip', 'unzip'],
  ['deflate', 'unzip'],
];
const big = Buffer.concat([text(3_000_000), noise(200_000)]);
const INPUTS = {
  'empty Buffer': Buffer.alloc(0),
  'empty string': '',
  'one byte': Buffer.from('a'),
  'tiny string': 'hello, world',
  Uint8Array: new Uint8Array([1, 2, 3, 4, 5, 250]),
  DataView: new DataView(new Uint8Array([9, 8, 7]).buffer),
  ArrayBuffer: new Uint8Array([4, 4, 4, 4]).buffer,
  '3.2 MB': big,
};
(async () => {
  for (const [c, d] of PAIRS)
    for (const [name, input] of Object.entries(INPUTS)) {
      const row = [`${c}/${d}`, name];
      try {
        const s = zlib[`${c}Sync`](input);
        const back = zlib[`${d}Sync`](s);
        const cb = await new Promise((r) => zlib[c](input, (e, v) => r(e ? err(e) : v)));
        const p = await util.promisify(zlib[c])(input);
        const pd = await util.promisify(zlib[d])(p);
        row.push(sha(s), sha(back), sha(cb), sha(p), sha(pd), Buffer.isBuffer(back));
      } catch (e) {
        row.push('threw', err(e));
      }
      console.log(row.join(' '));
    }
  for (let level = -1; level <= 9; level++)
    console.log('level', level, sha(zlib.deflateSync(big, { level })));
  for (const strategy of [1, 2, 3, 4])
    console.log(
      'strategy',
      strategy,
      sha(zlib.deflateSync(big.subarray(0, 300_000), { strategy })),
    );
  for (const memLevel of [1, 4, 9])
    for (const windowBits of [9, 12, 15])
      console.log(
        'memLevel/windowBits',
        memLevel,
        windowBits,
        sha(zlib.deflateRawSync(big.subarray(0, 300_000), { memLevel, windowBits })),
      );
  console.log(
    'info',
    Object.keys(zlib.deflateSync('x', { info: true })),
    zlib.deflateSync('x', { info: true }).engine.constructor.name,
  );
  console.log(
    'crc32',
    zlib.crc32(''),
    zlib.crc32('hello'),
    zlib.crc32(big),
    zlib.crc32(big, 123),
    zlib.crc32(new Uint16Array([1, 2])),
  );
})();
