import type { ParityCase } from '../../src/types.ts';

/**
 * `buf.slice(start, end)` is `this.subarray(start, end)` (Node v24): the same memory as the parent
 * (writes reach both ways), Node's `adjustOffset` coercion, a Buffer result; `buf.subarray` alike.
 * `Uint8Array.prototype.slice.call(buf)` still copies (a Buffer, through the species). Offsets are
 * printed relative to the parent: Node's small Buffers sit in its pool.
 */
const c: ParityCase = {
  code: `
    const { Buffer } = require('node:buffer');
    const proto = Object.getPrototypeOf;
    const hex = (v) => Buffer.prototype.toString.call(v, 'hex');

    const b = Buffer.from('abc');
    const s = b.slice(0, 1);
    s[0] = 0x7a;
    console.log('write-through', b.toString(), s.toString());
    b[0] = 0x79;
    console.log('parent-write', s.toString(), s.buffer === b.buffer, s.byteOffset - b.byteOffset);
    console.log('result', Buffer.isBuffer(s), s.constructor === Buffer, proto(s) === Buffer.prototype, s instanceof Buffer);

    const base = Buffer.from('0123456789');
    const args = [
      [], [undefined], [undefined, undefined], [2], [2, 5], [-3], [-3, -1], [-20], [-20, 2], [20], [5, 2],
      [2.9, 5.9], [-2.5], [NaN], [NaN, 3], [Infinity], [-Infinity], [0, Infinity], [0, -Infinity], [null], [null, null],
      ['3'], ['3', '6'], ['x'], [true, 4], [[2], [4]], [{ valueOf: () => 4 }], [1, undefined], [undefined, 4], [0, NaN],
      [2 ** 32 + 1], [-(2 ** 53)],
    ];
    for (const a of args) {
      const v = base.slice(...a);
      const w = base.subarray(...a);
      console.log('args', a.map((x) => (Array.isArray(x) ? '[' + x + ']' : String(x))).join('|'),
        v.toString(), v.length, v.byteOffset - base.byteOffset, w.toString(), v.buffer === base.buffer);
    }
    for (const a of [[Symbol('s')], [0, Symbol('e')], [1n], [{ valueOf() { throw new Error('VO'); } }]]) {
      try { base.slice(...a); console.log('throw', 'NO_THROW'); }
      catch (e) { console.log('throw', e.constructor.name, e.message); }
    }

    // A slice of a slice, and a write through every level.
    const outer = base.slice(2, 8);
    const inner = outer.slice(1, 3);
    inner.fill(0x2d);
    console.log('nested', base.toString(), outer.toString(), inner.toString(), inner.byteOffset - base.byteOffset);

    // Uint8Array's own slice still copies; the copy is a Buffer (species).
    const copy = Uint8Array.prototype.slice.call(base, 0, 2);
    copy[0] = 0x21;
    console.log('typed-slice', base.toString(), copy.toString(), Buffer.isBuffer(copy), copy.buffer === base.buffer);

    // The prototype members.
    const sl = Buffer.prototype.slice;
    const sub = Buffer.prototype.subarray;
    console.log('members', sl.name, sl.length, sub.name, sub.length, sl === Uint8Array.prototype.slice,
      sub === Uint8Array.prototype.subarray);
    const plain = new Uint8Array([1, 2, 3]);
    const viaSlice = sl.call(plain, 1);
    const viaSub = sub.call(plain, 1);
    plain[1] = 9;
    console.log('plain-receiver', proto(viaSlice) === Uint8Array.prototype, hex(viaSlice),
      Buffer.isBuffer(viaSub), hex(viaSub));
    try { sub.call({ length: 2 }); console.log('non-typed', 'NO_THROW'); }
    catch (e) { console.log('non-typed', e.constructor.name); }

    // slice reads this.subarray at call time.
    const own = Buffer.from('xyz');
    own.subarray = (a, e) => 'own-subarray:' + a + ':' + e;
    console.log('dynamic', own.slice(1, 2));

    // A Buffer over a resizable store: the slice has a fixed length (Node), it does not track.
    const rab = new ArrayBuffer(4, { maxByteLength: 8 });
    const tracked = Buffer.from(rab);
    const rs = tracked.slice();
    const rsub = tracked.subarray(1);
    rab.resize(8);
    console.log('resizable', tracked.length, rs.length, rsub.length);
    rab.resize(2);
    console.log('resizable-shrunk', tracked.length, rs.length, rsub.length);

  `,
};

export default c;
