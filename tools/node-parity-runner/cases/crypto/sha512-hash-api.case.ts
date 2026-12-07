import type { ParityCase } from '../../src/types.ts';

/**
 * The Hash/Hmac surface around sha512/sha384 = Node: the algorithm spellings Node
 * accepts (OpenSSL names, case, trailing spaces/NUL) and rejects, every `digest`
 * encoding, `copy()` mid-stream, the errors after `digest()`, Hmac's second
 * `digest()`, data/key type errors. sha256/sha1/md5 rows: the wrapper is shared.
 */
const c: ParityCase = {
  code: `
    const crypto = require('node:crypto');
    const show = (f) => {
      try { const r = f(); return r instanceof Uint8Array ? 'bytes:' + Buffer.from(r).toString('hex') : typeof r + ':' + JSON.stringify(r); }
      catch (e) { return 'throw:' + e.name + ':' + e.code + ':' + e.message; }
    };
    const accepted = ['sha512', 'SHA512', 'Sha512', 'sha-512', 'SHA-512', 'sHa-512', 'sha2-512', 'SHA2-512', 'rsa-sha512', 'RSA-SHA512',
      'sha512WithRSAEncryption', 'sha512withrsaencryption', '2.16.840.1.101.3.4.2.3', 'sha512 ', 'sha-512  ', 'sha512\\0', 'sha512\\0junk',
      'sha384', 'SHA384', 'sha-384', 'SHA-384', 'sha2-384', 'RSA-SHA384', 'sha384WithRSAEncryption', '2.16.840.1.101.3.4.2.2', 'SHA384 '];
    for (const n of accepted) {
      console.log('name', JSON.stringify(n), show(() => crypto.createHash(n).update('abc').digest('hex')),
        show(() => crypto.createHmac(n, 'k').update('abc').digest('hex')), show(() => crypto.hash(n, 'abc')));
    }
    const rejects = (f) => { try { f(); return 'accepts'; } catch { return 'rejects'; } };
    for (const n of ['sha2_512', 'sha_512', 'sha 512', ' sha512', 'sha512\\t', 'sha512\\n', 'id-sha512', 'sha-2-512', 'sha512x', 'sha5120',
      'ecdsa-with-sha512', 'sha512-RSA', 'sha384x', 'sha-384-', '2.16.840.1.101.3.4.2']) {
      console.log('rejected-name', JSON.stringify(n), rejects(() => crypto.createHash(n)), rejects(() => crypto.createHmac(n, 'k')), rejects(() => crypto.hash(n, 'abc')));
    }
    for (const alg of ['sha512', 'sha384', 'sha256', 'sha1', 'md5']) {
      for (const enc of ['hex', 'HEX', 'base64', 'Base64', 'base64url', 'latin1', 'binary', 'utf8', 'utf-8', 'UTF8', 'ascii', 'ucs2', 'ucs-2', 'utf16le', 'utf-16le', 'buffer', 'bogus', '', undefined, null, 5]) {
        console.log(alg, 'digest', JSON.stringify(enc), show(() => crypto.createHash(alg).update('digest me').digest(enc)));
      }
      const h = crypto.createHash(alg).update('part one ');
      const c1 = h.copy();
      h.update('part two');
      const c2 = h.copy();
      console.log(alg, 'copy', h.digest('hex'), c1.update('other').digest('hex'), c2.digest('hex'));
      console.log(alg, 'copy-of-copy', show(() => crypto.createHash(alg).update('a').copy().update('b').copy().digest('hex')));
      console.log(alg, 'after-digest', show(() => h.digest()), show(() => h.digest('hex')), show(() => h.update('x')), show(() => h.copy()));
      console.log(alg, 'copy-type', crypto.createHash(alg).copy() instanceof crypto.Hash);
      const m = crypto.createHmac(alg, 'key').update('data');
      console.log(alg, 'hmac', show(() => m.digest('hex')));
      for (const enc of [undefined, 'buffer', 'hex', 'base64', 'bogus']) console.log(alg, 'hmac-again', JSON.stringify(enc), show(() => m.digest(enc)));
      console.log(alg, 'hmac-update-after', show(() => m.update('x')));
      console.log(alg, 'hmac-digest-bogus', show(() => crypto.createHmac(alg, 'key').digest('bogus')));
      for (const [label, v] of [['number', 5], ['null', null], ['undefined', undefined], ['arraybuffer', new ArrayBuffer(2)], ['object', {}], ['array', [1, 2]]]) {
        console.log(alg, 'update', label, show(() => crypto.createHash(alg).update(v)), show(() => crypto.createHmac(alg, 'k').update(v)));
      }
      console.log(alg, 'hex-odd', show(() => crypto.createHash(alg).update('abc', 'hex')), show(() => crypto.createHmac(alg, 'k').update('abc', 'hex')));
      for (const [label, k] of [['null', null], ['number', 5], ['object', {}], ['array', [1]], ['undefined', undefined]]) {
        console.log(alg, 'hmac-key', label, show(() => crypto.createHmac(alg, k)));
      }
    }
  `,
};

export default c;
