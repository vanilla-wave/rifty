import type { ParityCase } from '../../src/types.ts';

/**
 * A `Uint8Array` written to a Writable or pushed to a Readable becomes a Buffer view through
 * Node's internal `FastBuffer`, not the public `Buffer.from` (a test double replacing it
 * changes nothing here).
 */
const c: ParityCase = {
  code: `
    const { Buffer } = require('node:buffer');
    const { Writable, Readable } = require('node:stream');
    const saved = Buffer.from;
    Buffer.from = () => 'X';
    const u8 = new Uint8Array([1, 2]);
    const seen = [];
    const w = new Writable({ write(chunk, enc, cb) { seen.push(['write', typeof chunk, Buffer.isBuffer(chunk), chunk.length, enc, chunk.buffer === u8.buffer]); cb(); } });
    w.write(u8);
    const r = new Readable({ read() {} });
    r.on('data', (chunk) => seen.push(['data', typeof chunk, Buffer.isBuffer(chunk), chunk.length, chunk.buffer === u8.buffer]));
    r.push(u8);
    r.push(null);
    r.on('end', () => { Buffer.from = saved; for (const row of seen) console.log(row.join(' ')); });
  `,
};

export default c;
