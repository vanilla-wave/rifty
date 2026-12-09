import type { ParityCase } from '../../src/types.ts';

/**
 * `buffer.transcode(source, fromEnc, toEnc)` against Node's ICU/simdutf converters: every pair of
 * ascii/latin1/ucs2/utf8 over adversarial bytes (malformed and truncated UTF-8, overlong forms,
 * lone and paired surrogates, odd-length ucs2, a BOM, default-ignorable code points), the
 * spellings, unsupported encodings (Node's `U_ILLEGAL_ARGUMENT_ERROR`), a refused conversion
 * (`U_INVALID_CHAR_FOUND`), the source check, an empty and a large source, the result's store.
 */
const c: ParityCase = {
  code: `
    const { Buffer, transcode } = require('node:buffer');
    const out = (f) => {
      try {
        const r = f();
        return r.toString('hex') + (Buffer.isBuffer(r) ? '' : ' not-buffer') + (r.byteOffset === 0 && r.buffer.byteLength === r.length ? '' : ' shared-store');
      } catch (e) {
        return 'threw ' + e.name + ' ' + e.code + ' ' + e.errno + ' ' + JSON.stringify(e.message) + ' [' + Object.keys(e) + ']';
      }
    };
    const ENC = ['ascii', 'latin1', 'ucs2', 'utf8'];
    const INPUTS = {
      ascii: [0x61, 0x62],
      high: [0x80, 0xff, 0xe9],
      utf8: [...Buffer.from('é€😀')],
      malformed: [0xc3, 0x28, 0xa0, 0xa1, 0xe2, 0x28, 0xa1, 0xf0, 0x90, 0x28, 0xbc, 0xff],
      truncated: [0xe2, 0x82],
      overlong: [0xc0, 0xaf, 0xed, 0xa0, 0x80, 0xf4, 0x90, 0x80, 0x80, 0xf8, 0x88],
      odd: [0x61, 0x00, 0x62],
      oneByte: [0x78],
      loneHigh: [0x3d, 0xd8, 0x61, 0x00],
      loneHighOdd: [0x41, 0xd8, 0xcf],
      loneLow: [0x00, 0xde],
      pair: [0x3d, 0xd8, 0x00, 0xde],
      bom: [0xef, 0xbb, 0xbf, 0x61, 0xff, 0xfe, 0x61, 0x00],
      ignorable: [...Buffer.from('a\\u00ad\\u200b\\ufeff\\uffa0\\u{e0001}b', 'utf16le')],
      nul: [0x00, 0x00, 0x00],
    };
    for (const [name, bytes] of Object.entries(INPUTS))
      for (const f of ENC) for (const t of ENC) console.log(name, f, '->', t, out(() => transcode(Buffer.from(bytes), f, t)));
    const SPELLINGS = ['UTF-8', 'Latin1', 'binary', 'BINARY', 'ucs-2', 'UCS2', 'utf16le', 'utf-16le', 'ASCII', undefined, null, ''];
    for (const s of SPELLINGS) console.log('spelling', String(s), out(() => transcode(Buffer.from('aé'), s, 'ucs2')), out(() => transcode(Buffer.from('aé', 'latin1'), 'latin1', s)));
    for (const s of ['hex', 'base64', 'base64url', 'buffer', 'utf32', 1, {}, Symbol.iterator])
      console.log('unsupported', typeof s === 'symbol' ? 'symbol' : String(s), out(() => transcode(Buffer.from('a'), s, 'utf8')), out(() => transcode(Buffer.from('a'), 'utf8', s)));
    console.log('empty unsupported', out(() => transcode(Buffer.alloc(0), 'hex', 'nope')));
    console.log('Uint8Array', out(() => transcode(new Uint8Array([0x61]), 'utf8', 'ucs2')));
    console.log('subarray', out(() => transcode(Buffer.from('xyz').subarray(1), 'latin1', 'ucs2')));
    for (const v of ['a', null, undefined, [0x61], new Uint16Array(1), new Uint8ClampedArray(1), new DataView(new ArrayBuffer(1)), new ArrayBuffer(1)])
      console.log('source', out(() => transcode(v, 'utf8', 'ucs2')));
    const big = Buffer.alloc(1 << 20);
    for (let i = 0; i < big.length; i++) big[i] = (i * 2654435761) >>> 24;
    for (const f of ENC) for (const t of ENC) {
      const r = out(() => transcode(big, f, t));
      console.log('large', f, '->', t, r.length > 80 ? require('crypto').createHash('sha256').update(r).digest('hex') : r);
    }
  `,
};

export default c;
