import type { ParityCase } from '../../src/types.ts';

/**
 * HMAC-sha512/sha384 = Node: keys shorter than, equal to and longer than the
 * 128-byte block (longer keys are hashed first), string keys (non-ASCII), every
 * key view shape incl. byteOffset and non-byte element types, ArrayBuffer keys,
 * chunked data, `digest` encodings. sha256 rows: the wrapper is shared.
 */
const c: ParityCase = {
  code: `
    const crypto = require('node:crypto');
    const pattern = (n, s) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 13 + s) & 0xff; return b; };
    const data = pattern(300, 5);
    for (const alg of ['sha512', 'sha384', 'sha256']) {
      for (const n of [0, 1, 20, 63, 64, 65, 127, 128, 129, 131, 200, 1000]) {
        console.log(alg, 'key', n, crypto.createHmac(alg, pattern(n, 1)).update(data).digest('hex'));
      }
      const k = pattern(160, 3);
      const keys = [
        ['str', 'key'], ['str-nonascii', 'kl\\u00fcch \\u20ac\\u{1F511}'], ['str-long', 'k'.repeat(129)], ['str-empty', ''],
        ['u8-offset', new Uint8Array(k.buffer, k.byteOffset + 3, 140)], ['u16', new Uint16Array([1, 2, 0xffff])],
        ['i32', new Int32Array([-1, 7])], ['dataview', new DataView(k.buffer, k.byteOffset + 9, 30)],
        ['arraybuffer', new Uint8Array([1, 2, 3]).buffer], ['buffer-slice', k.subarray(10, 140)],
      ];
      for (const [label, key] of keys) console.log(alg, label, crypto.createHmac(alg, key).update('message').digest('hex'));
      for (const s of [1, 111, 112, 128, 129]) {
        console.log(alg, 'split', s, crypto.createHmac(alg, 'key').update(data.subarray(0, s)).update(data.subarray(s)).digest('hex'));
      }
      console.log(alg, 'data-enc', crypto.createHmac(alg, 'key').update('00ff', 'hex').update('\\u00e9', 'latin1').update('aGk=', 'base64').digest('hex'));
      console.log(alg, 'data-views', crypto.createHmac(alg, 'key').update(new DataView(data.buffer, data.byteOffset + 2, 50)).update(new Int16Array([1, -1])).digest('hex'));
      for (const enc of ['base64', 'base64url', 'latin1', 'ucs2', 'buffer', undefined]) {
        const r = crypto.createHmac(alg, 'key').update('x').digest(enc);
        console.log(alg, 'digest', enc, r instanceof Uint8Array ? 'bytes:' + Buffer.from(r).toString('hex') : JSON.stringify(r));
      }
      console.log(alg, 'empty', crypto.createHmac(alg, '').digest('hex'));
    }
  `,
};

export default c;
