// node fflate-esm.mjs <out>: fflate as an ES module — `zipSync`, `unzipSync`.
// probe-pkg: fflate
// probe-ext: zip
import { readFileSync, writeFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
const out = process.argv[2];
const zipped = zipSync(
  { 'report.txt': strToU8('Quarterly report'), 'data.csv': readFileSync('fixtures/data.csv') },
  { mtime: new Date(2026, 6, 1) },
);
writeFileSync(out, zipped);
console.log('wrote', out, Object.keys(unzipSync(zipped)).length);
