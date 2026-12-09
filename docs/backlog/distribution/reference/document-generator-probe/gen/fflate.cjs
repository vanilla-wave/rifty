// node fflate.cjs <out>: README way, synchronous API — `zipSync` of a report bundle (folders, a
// stored PNG, per-file level, fixed mtime), `unzipSync` back, `gzipSync`/`gunzipSync`,
// `strToU8`/`strFromU8`.
// probe-pkg: fflate
// probe-ext: zip
const fs = require('node:fs');
const { zipSync, unzipSync, gzipSync, gunzipSync, strToU8, strFromU8 } = require('fflate');
const out = process.argv[2];
const mtime = new Date(2026, 6, 1, 12, 0, 0);
const zipped = zipSync(
  {
    'report.html': strToU8('<h1>Quarterly report</h1><p>Ünïcödé ✓</p>'),
    data: { 'data.csv': strToU8(fs.readFileSync('fixtures/data.csv', 'utf8').repeat(20)) },
    'img.png': [fs.readFileSync('fixtures/img.png'), { level: 0 }],
  },
  { level: 9, mtime },
);
const back = unzipSync(zipped);
const gz = gzipSync(strToU8('hello '.repeat(100)), { level: 6, mtime });
fs.writeFileSync(out, zipped);
fs.writeFileSync(out.replace(/\.zip$/, '.gz'), gz);
console.log(
  'wrote',
  out,
  Object.keys(back).join(','),
  strFromU8(back['report.html']).length,
  strFromU8(gunzipSync(gz)).length,
);
