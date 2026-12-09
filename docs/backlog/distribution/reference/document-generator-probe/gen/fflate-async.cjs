// node fflate-async.cjs <out>: README way, asynchronous API — `zip(data, opts, cb)` and
// `gzip(data, cb)`, which fflate runs on worker threads in Node; `unzip` back.
// probe-pkg: fflate
// probe-ext: zip
const fs = require('node:fs');
const { zip, unzip, gzip, strToU8 } = require('fflate');
const out = process.argv[2];
const mtime = new Date(2026, 6, 1, 12, 0, 0);
const files = {
  'report.txt': strToU8('Quarterly report\n'.repeat(500)),
  'data.csv': fs.readFileSync('fixtures/data.csv'),
};
zip(files, { level: 6, mtime }, (err, zipped) => {
  if (err) throw err;
  fs.writeFileSync(out, zipped);
  gzip(strToU8('hello '.repeat(1000)), { mtime }, (e2, gz) => {
    if (e2) throw e2;
    unzip(zipped, (e3, back) => {
      if (e3) throw e3;
      console.log('wrote', out, Object.keys(back).join(','), gz.length > 0);
    });
  });
});
