// Brotli and zstd: every member, after Node's own option validation. No engine in rifty: a named gap
// (backlog runtime-js/zlib-brotli-zstd), pinned whole by the test; Node compresses.
const zlib = require('node:zlib');
const { err, sha } = require('./lib.js');

const show = (v) => (Buffer.isBuffer(v) ? sha(v) : typeof v);
const calls = {
  brotliCompressSync: () => zlib.brotliCompressSync('x'),
  brotliDecompressSync: () =>
    zlib.brotliDecompressSync(Buffer.from([0x0b, 0x00, 0x80, 0x78, 0x03])),
  zstdCompressSync: () => zlib.zstdCompressSync('x'),
  zstdDecompressSync: () => zlib.zstdDecompressSync(Buffer.alloc(4)),
  createBrotliCompress: () => zlib.createBrotliCompress(),
  createBrotliDecompress: () => zlib.createBrotliDecompress(),
  createZstdCompress: () => zlib.createZstdCompress(),
  createZstdDecompress: () => zlib.createZstdDecompress(),
  'new BrotliCompress': () => new zlib.BrotliCompress(),
  'new ZstdDecompress': () => new zlib.ZstdDecompress(),
  'brotliCompress invalid param': () => zlib.brotliCompressSync('x', { params: { 9999: 1 } }),
};
for (const [name, f] of Object.entries(calls)) {
  try {
    console.log(name, 'ok', show(f()));
  } catch (e) {
    console.log(name, 'threw', err(e), e.feature ?? '');
  }
}
try {
  zlib.brotliCompress('x', (e, v) => console.log('brotliCompress callback', e ? err(e) : sha(v)));
} catch (e) {
  console.log('brotliCompress threw', err(e));
}
