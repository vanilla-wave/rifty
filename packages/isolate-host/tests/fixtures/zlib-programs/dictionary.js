// A dictionary for zlib and raw, sync and stream, with params() after a sync flush.
const zlib = require('node:zlib');
const { sha, err, text } = require('./lib.js');

const T = text(200_000);
const DICT = T.subarray(0, 4096);
for (const [c, d] of [
  ['deflate', 'inflate'],
  ['deflateRaw', 'inflateRaw'],
]) {
  const z = zlib[`${c}Sync`](T, { dictionary: DICT });
  console.log(c, sha(z), zlib[`${d}Sync`](z, { dictionary: DICT }).equals(T));
  try {
    zlib[`${d}Sync`](z, { dictionary: T.subarray(1, 4097) });
    console.log(d, 'other dictionary ok');
  } catch (e) {
    console.log(d, 'other dictionary', err(e));
  }
}
const s = zlib.createDeflate({ dictionary: DICT, level: 9 });
const out = [];
s.on('data', (c) => out.push(c));
s.write(T.subarray(0, 50_000));
s.flush(zlib.constants.Z_SYNC_FLUSH, () => {
  s.params(1, zlib.constants.Z_HUFFMAN_ONLY, (e) => {
    console.log('params', e ?? null);
    s.end(T.subarray(50_000));
  });
});
s.on('end', () => {
  const all = Buffer.concat(out);
  console.log('stream', sha(all), zlib.inflateSync(all, { dictionary: DICT }).equals(T));
});
