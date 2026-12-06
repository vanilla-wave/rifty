// Error paths, sync, callback and stream: truncated and corrupt input, a wrong header, Z_BUF_ERROR,
// finishFlush, maxOutputLength, trailing bytes, a dictionary missing or wrong, invalid arguments.
const zlib = require('node:zlib');
const { sha, err, text } = require('./lib.js');

const T = text(100_000);
const Z = zlib.deflateSync(T);
const G = zlib.gzipSync(T);
const R = zlib.deflateRawSync(T);
const DICT = Buffer.from('alpha beta gamma delta epsilon');
const ZD = zlib.deflateSync(T, { dictionary: DICT });
const flipped = Buffer.from(Z);
flipped[200] ^= 0xff;
const rows = {
  'inflate truncated': () => zlib.inflateSync(Z.subarray(0, Z.length - 20)),
  'inflate truncated, finishFlush Z_SYNC_FLUSH': () =>
    zlib.inflateSync(Z.subarray(0, Z.length - 20), { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
  'gunzip truncated header': () => zlib.gunzipSync(G.subarray(0, 5)),
  'inflate corrupt': () => zlib.inflateSync(flipped),
  'inflate of gzip': () => zlib.inflateSync(G),
  'gunzip of zlib': () => zlib.gunzipSync(Z),
  'inflateRaw of zlib': () => zlib.inflateRawSync(Z),
  'unzip of raw': () => zlib.unzipSync(R),
  'unzip of garbage': () => zlib.unzipSync(Buffer.from('garbage!garbage!')),
  'inflate empty': () => zlib.inflateSync(Buffer.alloc(0)),
  'gunzip, zero padding after': () => zlib.gunzipSync(Buffer.concat([G, Buffer.alloc(10)])),
  'gunzip, garbage after': () => zlib.gunzipSync(Buffer.concat([G, Buffer.from('xyz')])),
  'inflate, newline after': () => zlib.inflateSync(Buffer.concat([Z, Buffer.from('\n')])),
  'inflate, maxOutputLength 1000': () => zlib.inflateSync(Z, { maxOutputLength: 1000 }),
  'inflate, missing dictionary': () => zlib.inflateSync(ZD),
  'inflate, wrong dictionary': () => zlib.inflateSync(ZD, { dictionary: Buffer.from('nope') }),
  'inflate, right dictionary': () => zlib.inflateSync(ZD, { dictionary: DICT }),
  'deflate level 10': () => zlib.deflateSync('x', { level: 10 }),
  'deflate windowBits 7': () => zlib.deflateSync('x', { windowBits: 7 }),
  'deflate windowBits 8': () => zlib.deflateSync('x', { windowBits: 8 }),
  'deflate memLevel 0': () => zlib.deflateSync('x', { memLevel: 0 }),
  'deflate strategy 5': () => zlib.deflateSync('x', { strategy: 5 }),
  'deflate chunkSize 10': () => zlib.deflateSync('x', { chunkSize: 10 }),
  'deflate number input': () => zlib.deflateSync(123),
  'deflate dictionary string': () => zlib.deflateSync('x', { dictionary: 'abc' }),
  'inflate finishFlush 9': () => zlib.inflateSync(Z, { finishFlush: 9 }),
  'crc32 number': () => zlib.crc32(5),
  'crc32 value -1': () => zlib.crc32('x', -1),
  'brotli invalid param': () => zlib.brotliCompressSync('x', { params: { 9999: 1 } }),
  'zstd invalid param': () => zlib.zstdCompressSync('x', { params: { 9999: 1 } }),
};
const show = (v) => (Buffer.isBuffer(v) ? sha(v) : String(v));
(async () => {
  for (const [name, f] of Object.entries(rows)) {
    try {
      console.log('sync', name, 'ok', show(f()));
    } catch (e) {
      console.log('sync', name, 'threw', err(e), e.feature ?? '');
    }
  }
  const async = {
    'inflate truncated': (cb) => zlib.inflate(Z.subarray(0, Z.length - 20), cb),
    'inflate corrupt': (cb) => zlib.inflate(flipped, cb),
    'gunzip of zlib': (cb) => zlib.gunzip(Z, cb),
    'inflate, missing dictionary': (cb) => zlib.inflate(ZD, cb),
    'inflate, maxOutputLength 1000': (cb) => zlib.inflate(Z, { maxOutputLength: 1000 }, cb),
    'gunzip, garbage after': (cb) => zlib.gunzip(Buffer.concat([G, Buffer.from('xyz')]), cb),
  };
  for (const [name, f] of Object.entries(async))
    console.log(
      'callback',
      name,
      await new Promise((r) => f((e, v) => r(e ? `error ${err(e)}` : `ok ${show(v)}`))),
    );
  const streams = {
    'inflate truncated': () => zlib.createInflate().end(Z.subarray(0, Z.length - 20)),
    'gunzip of zlib': () => zlib.createGunzip().end(Z),
    'inflate corrupt': () => zlib.createInflate().end(flipped),
    'gunzip two members and garbage': () =>
      zlib.createGunzip().end(Buffer.concat([G, G, Buffer.from('xyz')])),
  };
  for (const [name, make] of Object.entries(streams)) {
    const s = make();
    const out = [];
    const events = [];
    s.on('data', (c) => out.push(c));
    // `_writeState` at the error: Node leaves the failed write's result unset (AfterThreadPoolWork).
    for (const ev of ['error', 'end', 'finish', 'close'])
      s.on(ev, (e) => events.push(ev === 'error' ? `error ${err(e)} [${s._writeState}]` : ev));
    await new Promise((r) => s.on('close', r));
    console.log(
      'stream',
      name,
      sha(Buffer.concat(out)),
      events.join(', '),
      s.destroyed,
      s.bytesWritten,
    );
  }
})();
