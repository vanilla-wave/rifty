import type { ParityCase } from '../../src/types.ts';

/**
 * Which calls hand out a view into the shared pool slab (`lib/buffer.js` `allocate`,
 * `fromStringFast`, `fromArrayLike`), and where: per call its length, `byteOffset`,
 * `.buffer.byteLength` and the slab's identity (`#n` = n-th ArrayBuffer seen). Threshold
 * `poolSize >>> 1`, 8-byte alignment, a string's worst-case estimate (`length * 4`) deciding a
 * new slab, the slab filling, `poolSize` reassigned, the zero-length and unpooled calls.
 * Unwritten bytes are never printed (the slab is not zero-filled).
 */
const c: ParityCase = {
  code: `
    process.noDeprecation = true;
    const { Buffer, SlowBuffer } = require('node:buffer');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    const seen = [];
    const id = (ab) => { let i = seen.indexOf(ab); if (i < 0) { seen.push(ab); i = seen.length - 1; } return i; };
    const show = (label, b) => console.log(label, b.length, b.byteOffset, b.buffer.byteLength, '#' + id(b.buffer));
    show('allocUnsafe 1', Buffer.allocUnsafe(1));
    show('allocUnsafe 3', Buffer.allocUnsafe(3));
    show('allocUnsafe 8', Buffer.allocUnsafe(8));
    show('allocUnsafe 0', Buffer.allocUnsafe(0));
    show('allocUnsafe 4095', Buffer.allocUnsafe(4095));
    show('allocUnsafe 4096', Buffer.allocUnsafe(4096));
    show('from ab', Buffer.from('ab'));
    show('from empty', Buffer.from(''));
    show('from euro', Buffer.from('\\u20ac'));
    show('from hex', Buffer.from('abcd', 'hex'));
    show('from bad hex', Buffer.from('zz', 'hex'));
    show('from base64', Buffer.from('YWJj', 'base64'));
    show('from latin1', Buffer.from('abc', 'latin1'));
    show('from utf16le', Buffer.from('ab', 'utf16le'));
    show('from 1100 chars', Buffer.from('x'.repeat(1100)));
    show('from 1024 euro', Buffer.from('\\u20ac'.repeat(1024)));
    show('from 1366 euro', Buffer.from('\\u20ac'.repeat(1366)));
    show('from 4096 chars', Buffer.from('x'.repeat(4096)));
    show('from String object', Buffer.from(new String('ab')));
    show('from array', Buffer.from([1, 2, 3]));
    show('from empty array', Buffer.from([]));
    show('from Uint8Array', Buffer.from(new Uint8Array([1, 2])));
    show('from Uint16Array', Buffer.from(new Uint16Array([1, 2])));
    show('from Buffer', Buffer.from(Buffer.alloc(5)));
    show('from array-like', Buffer.from({ length: 2, 0: 1, 1: 2 }));
    show('from toJSON', Buffer.from({ type: 'Buffer', data: [1, 2] }));
    show('from 4095 array', Buffer.from(new Array(4095).fill(1)));
    show('from 4096 array', Buffer.from(new Array(4096).fill(1)));
    const ab = new ArrayBuffer(16);
    show('from ArrayBuffer', Buffer.from(ab, 4, 4));
    show('concat', Buffer.concat([Buffer.alloc(2), Buffer.alloc(3)]));
    show('concat empty list', Buffer.concat([]));
    show('concat zero length', Buffer.concat([Buffer.alloc(0)]));
    show('concat padded', Buffer.concat([Buffer.alloc(1)], 10));
    show('concat 4096', Buffer.concat([Buffer.alloc(4096)]));
    show('copyBytesFrom', Buffer.copyBytesFrom(new Uint16Array([1, 2, 3])));
    show('copyBytesFrom empty', Buffer.copyBytesFrom(new Uint8Array(0)));
    show('copyBytesFrom window', Buffer.copyBytesFrom(new Uint8Array(10), 2, 3));
    show('alloc', Buffer.alloc(5));
    show('alloc fill', Buffer.alloc(5, 1));
    show('allocUnsafeSlow', Buffer.allocUnsafeSlow(5));
    show('SlowBuffer', SlowBuffer(5));
    show('of', Buffer.of(1, 2));
    show('Buffer(n)', Buffer(5));
    show('new Buffer(string)', new Buffer('ab'));
    show('Buffer(array)', Buffer([1, 2]));
    show('slice of pooled', Buffer.from('abcdef').subarray(2, 4));
    // Fill a slab to \`free\` bytes left, in pooled steps (probe = allocUnsafe(1) + its 8-byte alignment).
    const fill = (slab, free) => {
      for (let i = 0; i < 2048; i++) {
        const rem = slab - Buffer.allocUnsafe(1).byteOffset - 8;
        if (rem <= free) return rem;
        Buffer.allocUnsafe(Math.min(((Buffer.poolSize >>> 1) - 1) & ~7, rem - free));
      }
      return 'never';
    };
    const a = Buffer.allocUnsafe(4000), b = Buffer.allocUnsafe(4000);
    show('fill a', a); show('fill b', b);
    show('after fill', Buffer.allocUnsafe(300));
    // A 10-char string needs its worst case (40 bytes) free; an array its length.
    console.log('left', fill(8192, 32));
    show('estimate', Buffer.from('0123456789'));
    console.log('left', fill(8192, 32));
    show('array fits', Buffer.from(new Array(10).fill(1)));
    show('past the end', Buffer.allocUnsafe(16));
    show('next slab', Buffer.allocUnsafe(1));
    // poolSize reassigned: the threshold reads it per call, the slab size at the next slab.
    Buffer.poolSize = 64;
    show('ps64 31', Buffer.allocUnsafe(31));
    show('ps64 32', Buffer.allocUnsafe(32));
    console.log('left', fill(8192, 0));
    show('ps64 new slab', Buffer.allocUnsafe(20));
    show('ps64 next', Buffer.from('abc'));
    show('ps64 over', Buffer.allocUnsafe(30));
    show('ps64 after over', Buffer.allocUnsafe(1));
    Buffer.poolSize = 16384;
    show('ps16k 5000', Buffer.allocUnsafe(5000));
    show('ps16k after', Buffer.allocUnsafe(10));
    Buffer.poolSize = 0;
    show('ps0 1', Buffer.allocUnsafe(1));
    show('ps0 from', Buffer.from('a'));
    Buffer.poolSize = 8192;
    show('reset', Buffer.allocUnsafe(1));
    console.log('poolSize', Buffer.poolSize, Object.getOwnPropertyDescriptor(Buffer, 'poolSize').writable);
  `,
};

export default c;
