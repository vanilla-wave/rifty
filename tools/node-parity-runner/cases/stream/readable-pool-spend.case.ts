import type { ParityCase } from '../../src/types.ts';

/**
 * A Readable's `read()` and the Buffer pool (`lib/internal/streams/readable.js` `fromList`, `readableAddChunk`):
 * joining several chunks is `Buffer.allocUnsafe(n)` (a pool slice), `read(n)` inside the first chunk is a view of
 * it (no spend), a set encoding keeps strings (decoded at push: no join, no spend; a string in the same encoding is
 * kept as is, another one is `Buffer.from` first).
 */
const c: ParityCase = {
  code: `
    const { Buffer } = require('node:buffer');
    const { Readable } = require('node:stream');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    let last = Buffer.allocUnsafe(1).byteOffset;
    const a = Buffer.allocUnsafeSlow(3).fill(97);
    const b = Buffer.allocUnsafeSlow(3).fill(98);
    const step = (label, f) => {
      const r = f();
      const at = Buffer.allocUnsafe(1).byteOffset;
      const out = typeof r === 'string' ? JSON.stringify(r)
        : r.length + ' ' + r.byteOffset + ' ' + r.buffer.byteLength + (r.buffer === a.buffer ? ' a' : '') + ' ' + r.toString();
      console.log(label, 'spends', at - last - 8, out);
      last = at;
    };
    const source = (...chunks) => { const r = new Readable({ read() {} }); for (const c of chunks) r.push(c); return r; };
    step('read() of two', () => source(a, b).read());
    step('read(4) of two', () => source(a, b).read(4));
    const one = source(a);
    step('read(2) of one', () => one.read(2));
    step('then read()', () => one.read());
    step('read(3) of two', () => source(a, b).read(3));
    step('utf8 read() of two', () => { const r = source(); r.setEncoding('utf8'); r.push(a); r.push(b); return r.read(); });
    step('utf8 push string', () => { const r = source(); r.setEncoding('utf8'); r.push('xy'); r.push('z'); return r.read(); });
    step('hex push string', () => { const r = source(); r.setEncoding('hex'); r.push('xy'); return r.read(); });
    step('latin1 read() of two', () => { const r = source(); r.setEncoding('latin1'); r.push(a); r.push(b); return r.read(); });
  `,
};

export default c;
