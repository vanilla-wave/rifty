// node pako-esm.mjs <out>: pako as an ES module — `gzip`, `ungzip`.
// probe-pkg: pako
// probe-ext: gz
import { readFileSync, writeFileSync } from 'node:fs';
import { gzip, ungzip } from 'pako';
const out = process.argv[2];
const text = readFileSync('fixtures/data.csv', 'utf8');
const gz = gzip(text);
writeFileSync(out, gz);
console.log('wrote', out, ungzip(gz, { to: 'string' }) === text);
