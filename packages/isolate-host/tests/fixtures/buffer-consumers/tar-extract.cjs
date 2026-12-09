// node tar-extract.cjs <out>: tar@8 `createSync` of a gzip archive, then `extractSync` of it (reads
// `require('buffer').constants.MAX_LENGTH`): the archive's sha-256 and every extracted file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSync, extractSync } = require('tar');
const out = path.resolve(process.argv[2]);
fs.mkdirSync('src/dir', { recursive: true });
fs.writeFileSync('src/a.txt', 'alpha\n');
fs.writeFileSync(
  'src/dir/b.bin',
  Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 31) & 0xff)),
);
const mtime = new Date(0);
createSync({ gzip: true, file: out, cwd: 'src', portable: true, mtime }, ['a.txt', 'dir']);
const archive = fs.readFileSync(out);
console.log('archive', archive.length, crypto.createHash('sha256').update(archive).digest('hex'));
fs.mkdirSync('dest');
extractSync({ file: out, cwd: 'dest' });
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((x, y) => (x.name < y.name ? -1 : 1))
    .flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory()
        ? [`${p}/`, ...walk(p)]
        : [`${p} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`];
    });
console.log(walk('dest').join('\n'));
