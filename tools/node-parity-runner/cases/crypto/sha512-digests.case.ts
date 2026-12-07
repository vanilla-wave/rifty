import type { ParityCase } from '../../src/types.ts';

/**
 * sha512/sha384 digests = Node: lengths around the 128-byte block and its 112-byte
 * length-field boundary, 1M 'a' (FIPS vector), every input string encoding, views
 * with byteOffset, chunk splits, byte-by-byte, `crypto.hash` one-shot.
 */
const c: ParityCase = {
  code: `
    const crypto = require('node:crypto');
    const pattern = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff; return b; };
    for (const alg of ['sha512', 'sha384']) {
      const d = (...parts) => { const h = crypto.createHash(alg); for (const p of parts) h.update(...p); return h.digest('hex'); };
      for (const n of [0, 1, 55, 56, 63, 64, 65, 111, 112, 113, 127, 128, 129, 239, 240, 241, 255, 256, 257, 1000, 100000]) {
        console.log(alg, 'len', n, d([pattern(n)]));
      }
      console.log(alg, 'million-a', d(['a'.repeat(1000000)]));
      for (const s of ['', 'abc', 'h\\u00e9llo w\\u00f6rld \\u20ac\\u{1F600}', '\\ud800 lone', 'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu']) {
        console.log(alg, 'str', JSON.stringify(s), d([s]));
      }
      const inputs = [['00ff10Ab', 'hex'], ['00ff10Ab', 'HEX'], ['zz', 'hex'], ['aGVsbG8=', 'base64'], ['aGVs bG8', 'base64'], ['aGVsbG8_-w', 'base64url'],
        ['h\\u00e9\\u20ac', 'latin1'], ['h\\u00e9\\u20ac', 'binary'], ['h\\u00e9\\u20ac', 'ascii'], ['h\\u00e9\\u20ac', 'ucs2'], ['h\\u00e9\\u20ac', 'utf16le'],
        ['h\\u00e9\\u20ac', 'utf-8'], ['h\\u00e9\\u20ac', 'utf8'], ['h\\u00e9\\u20ac', undefined], ['h\\u00e9\\u20ac', null], ['h\\u00e9\\u20ac', 'bogus']];
      for (const [s, enc] of inputs) console.log(alg, 'enc', enc, JSON.stringify(s), d([s, enc]));
      const p = pattern(300);
      console.log(alg, 'buffer-slice', d([p.subarray(3, 200)]));
      console.log(alg, 'u8-offset', d([new Uint8Array(p.buffer, p.byteOffset + 5, 150)]));
      console.log(alg, 'int32', d([new Int32Array([1, -2, 0x7fffffff, -0x80000000])]));
      console.log(alg, 'float64', d([new Float64Array([Math.PI, -0, Infinity])]));
      console.log(alg, 'dataview-offset', d([new DataView(p.buffer, p.byteOffset + 7, 130)]));
      for (const s of [1, 7, 64, 111, 112, 127, 128, 129, 250]) console.log(alg, 'split', s, d([p.subarray(0, s)], [p.subarray(s)]));
      console.log(alg, 'three', d([p.subarray(0, 100)], [p.subarray(100, 100)], [p.subarray(100)]));
      const h = crypto.createHash(alg);
      for (let i = 0; i < 260; i++) h.update(p.subarray(i, i + 1));
      console.log(alg, 'byte-by-byte', h.digest('hex'));
      console.log(alg, 'chain', crypto.createHash(alg).update('a').update(Buffer.from('b')).update('63', 'hex').digest('base64'));
      console.log(alg, 'hash', crypto.hash(alg, 'abc'), crypto.hash(alg, p, 'base64'), crypto.hash(alg, new DataView(p.buffer, 9, 140), 'base64url'));
      console.log(alg, 'hash-buffer', crypto.hash(alg, 'abc', 'buffer') instanceof Uint8Array, crypto.hash(alg, 'abc', 'buffer').length);
      console.log(alg, 'getHashes', crypto.getHashes().includes(alg));
    }
  `,
};

export default c;
