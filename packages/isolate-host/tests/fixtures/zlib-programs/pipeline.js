// stream/promises pipeline through gzip and gunzip (an async generator between), and its errors.
const fs = require('node:fs');
const { Readable, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');
const { sha, err, text } = require('./lib.js');

fs.mkdirSync('in', { recursive: true });
fs.writeFileSync('in/text.txt', text(1_000_000));
const sink = () =>
  new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
(async () => {
  await pipeline(
    fs.createReadStream('in/text.txt'),
    zlib.createGzip({ level: 1 }),
    fs.createWriteStream('out/p.gz'),
  );
  console.log('out/p.gz', sha(fs.readFileSync('out/p.gz')));
  await pipeline(
    fs.createReadStream('out/p.gz'),
    zlib.createGunzip(),
    async function* (source) {
      for await (const chunk of source) yield chunk.toString('latin1').toUpperCase();
    },
    fs.createWriteStream('out/p.txt'),
  );
  console.log('out/p.txt', sha(fs.readFileSync('out/p.txt')));
  const gz = fs.readFileSync('out/p.gz');
  const cases = {
    'not gzip': [Buffer.from('this is not gzip data at all')],
    truncated: [gz.subarray(0, gz.length - 10)],
    'corrupt body': [
      Buffer.concat([gz.subarray(0, 100), Buffer.alloc(50, 0xff), gz.subarray(150)]),
    ],
    'empty input': [],
  };
  for (const [name, chunks] of Object.entries(cases)) {
    const g = zlib.createGunzip();
    try {
      await pipeline(Readable.from(chunks), g, sink());
      console.log(name, 'resolved', g.bytesWritten);
    } catch (e) {
      console.log(name, 'rejected', err(e), g.destroyed, g.bytesWritten);
    }
  }
  const ac = new AbortController();
  const slow = new Readable({
    read() {
      setTimeout(() => this.push(Buffer.alloc(1000, 97)), 5);
    },
  });
  setTimeout(() => ac.abort(), 50);
  try {
    await pipeline(slow, zlib.createDeflate(), sink(), { signal: ac.signal });
  } catch (e) {
    console.log('aborted', err(e));
  }
})();
