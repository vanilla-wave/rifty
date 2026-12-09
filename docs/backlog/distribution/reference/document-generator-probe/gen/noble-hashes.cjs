// node noble-hashes.cjs <out>: README way — checksums of a report bundle: `sha256`, `sha512`,
// `sha3_256`, `blake3`, `hmac(sha256, …)`, `pbkdf2`, `bytesToHex`; a SHA256SUMS-like file.
// @noble/hashes 2 is ES-module-only, here by `require`.
// probe-pkg: @noble/hashes
// probe-ext: txt
const fs = require('node:fs');
const { sha256, sha512 } = require('@noble/hashes/sha2.js');
const { sha3_256 } = require('@noble/hashes/sha3.js');
const { blake3 } = require('@noble/hashes/blake3.js');
const { hmac } = require('@noble/hashes/hmac.js');
const { pbkdf2 } = require('@noble/hashes/pbkdf2.js');
const { bytesToHex, utf8ToBytes } = require('@noble/hashes/utils.js');
const out = process.argv[2];
const lines = [];
for (const f of ['data.csv', 'img.png', 'photo.jpg', 'report.md']) {
  const b = new Uint8Array(fs.readFileSync(`fixtures/${f}`));
  lines.push(
    `${bytesToHex(sha256(b))}  ${f}`,
    `${bytesToHex(sha512(b)).slice(0, 32)}  ${f} sha512`,
    `${bytesToHex(sha3_256(b)).slice(0, 32)}  ${f} sha3`,
    `${bytesToHex(blake3(b)).slice(0, 32)}  ${f} blake3`,
  );
}
lines.push(bytesToHex(hmac(sha256, utf8ToBytes('key'), utf8ToBytes('report'))));
lines.push(bytesToHex(pbkdf2(sha256, 'password', 'salt', { c: 1000, dkLen: 32 })));
fs.writeFileSync(out, `${lines.join('\n')}\n`);
console.log('wrote', out, lines.length);
