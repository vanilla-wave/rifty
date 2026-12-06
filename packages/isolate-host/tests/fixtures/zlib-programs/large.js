// A 48 MiB input: gzipSync and gunzipSync, the callback forms, and a stream fed in 64 KiB chunks.
const { Readable } = require('node:stream');
const zlib = require('node:zlib');
const { sha, text } = require('./lib.js');

const input = text(48 * 1024 * 1024);
const gz = zlib.gzipSync(input);
console.log('gzipSync', sha(gz));
console.log('gunzipSync', zlib.gunzipSync(gz).equals(input));
zlib.deflateRaw(input, { level: 1 }, (e, raw) => {
  console.log('deflateRaw', e, sha(raw));
  zlib.inflateRaw(raw, (e2, back) => {
    console.log('inflateRaw', e2, back.equals(input));
    const chunks = [];
    const g = zlib.createGzip();
    g.on('data', (c) => chunks.push(c));
    g.on('end', () => console.log('stream', Buffer.concat(chunks).equals(gz), g.bytesWritten));
    Readable.from(
      (function* () {
        for (let i = 0; i < input.length; i += 65536) yield input.subarray(i, i + 65536);
      })(),
    ).pipe(g);
  });
});
