// archiver 5.3.2 (exceljs's): a zip at level 9 and at its default, and a tar.gz, each piped to an fs
// write stream; entries from an fs read stream, a Buffer, an empty Buffer and a directory. The tar is
// read back through gunzip.
const fs = require('node:fs');
const zlib = require('node:zlib');
const archiver = require('archiver');
const { sha, text, noise } = require('./lib.js');

fs.mkdirSync('in', { recursive: true });
fs.writeFileSync('in/a.txt', text(200_000));
fs.writeFileSync('in/b.bin', Buffer.concat([noise(50_000), text(150_000)]));
const date = new Date(Date.UTC(2024, 0, 2, 3, 4, 6));
async function make(format, options, file) {
  const out = fs.createWriteStream(file);
  const a = archiver(format, options);
  const closed = new Promise((resolve, reject) => {
    out.on('close', resolve);
    a.on('error', reject);
    a.on('warning', reject);
  });
  a.pipe(out);
  a.append(fs.createReadStream('in/a.txt'), { name: 'a.txt', date, mode: 0o644 });
  a.append(fs.readFileSync('in/b.bin'), { name: 'dir/b.bin', date, mode: 0o600 });
  a.append(Buffer.alloc(0), { name: 'empty.txt', date, mode: 0o644 });
  a.append(null, { name: 'sub/', type: 'directory', date, mode: 0o755 });
  await a.finalize();
  await closed;
  const bytes = fs.readFileSync(file);
  console.log(file, sha(bytes), a.pointer());
  return bytes;
}
(async () => {
  await make('zip', { zlib: { level: 9 } }, 'out/level9.zip');
  await make('zip', {}, 'out/default.zip');
  const tgz = await make('tar', { gzip: true, gzipOptions: { level: 6 } }, 'out/a.tar.gz');
  console.log('tar', sha(zlib.gunzipSync(tgz)));
})();
