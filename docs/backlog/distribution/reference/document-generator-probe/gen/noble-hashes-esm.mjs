// node noble-hashes-esm.mjs <out>: @noble/hashes as an ES module — `sha256`, `bytesToHex`.
// probe-pkg: @noble/hashes
// probe-ext: txt
import { readFileSync, writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
const out = process.argv[2];
const h = bytesToHex(sha256(new Uint8Array(readFileSync('fixtures/data.csv'))));
writeFileSync(out, `${h}  data.csv\n`);
console.log('wrote', out, h.length);
