// zlib streams piped from fs read streams to fs write streams and back, three formats and options.
const fs = require('node:fs');
const { once } = require('node:events');
const zlib = require('node:zlib');
const { sha, text, noise } = require('./lib.js');

fs.mkdirSync('in', { recursive: true });
fs.writeFileSync('in/text.txt', text(2_000_000));
fs.writeFileSync('in/noise.bin', noise(500_000));
async function pipe(from, through, to, readOptions) {
  const w = fs.createWriteStream(to);
  fs.createReadStream(from, readOptions).pipe(through).pipe(w);
  await once(w, 'close');
  console.log(to, sha(fs.readFileSync(to)), through.bytesWritten);
}
(async () => {
  await pipe('in/text.txt', zlib.createGzip(), 'out/text.gz');
  await pipe('out/text.gz', zlib.createGunzip(), 'out/text.txt');
  await pipe('in/text.txt', zlib.createDeflateRaw({ level: 1, chunkSize: 1024 }), 'out/text.raw', {
    highWaterMark: 1000,
  });
  await pipe('out/text.raw', zlib.createInflateRaw({ chunkSize: 4096 }), 'out/text-raw.txt');
  const opts = { memLevel: 9, windowBits: 12, strategy: zlib.constants.Z_FILTERED };
  await pipe('in/noise.bin', zlib.createDeflate(opts), 'out/noise.zz');
  await pipe('out/noise.zz', zlib.createUnzip(), 'out/noise.bin');
  for (const f of ['text.txt', 'text-raw.txt'])
    console.log(f, fs.readFileSync(`out/${f}`).equals(fs.readFileSync('in/text.txt')));
  console.log('noise', fs.readFileSync('out/noise.bin').equals(fs.readFileSync('in/noise.bin')));
})();
