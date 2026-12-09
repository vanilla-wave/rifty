import type { ParityCase } from '../../src/types.ts';

/**
 * How much of the Buffer pool each module call spends (the next slice's offset moves), and whether
 * its result is a slice: Node's JS that calls `Buffer.from`/`concat`/`allocUnsafe` spends it (an
 * HMAC string key, a Writable's or Readable's string chunk), its native work does not (a hash of a
 * string, a digest, `randomBytes`, `TextEncoder`, a pipe/TTY stdout write, `stream/consumers`).
 */
const c: ParityCase = {
  code: `
    const { Buffer } = require('node:buffer');
    const crypto = require('node:crypto');
    const { Readable, Writable } = require('node:stream');
    const consumers = require('node:stream/consumers');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    const rows = [];
    let last = Buffer.allocUnsafe(1).byteOffset;
    const step = (label, f) => {
      const r = f();
      const at = Buffer.allocUnsafe(1).byteOffset;
      const slice = r && r.buffer ? ' result ' + r.length + ' ' + r.byteOffset + ' ' + r.buffer.byteLength : '';
      rows.push(label + ' spends ' + (at - last - 8) + slice);
      last = at;
    };
    step('nothing', () => {});
    step('hash update string', () => { crypto.createHash('sha256').update('abc'); });
    step('hash digest', () => crypto.createHash('sha256').update('abc').digest());
    step('hash digest hex', () => { crypto.createHash('sha256').update('abc').digest('hex'); });
    step('hmac string key', () => { crypto.createHmac('sha256', 'key'); });
    step('randomBytes', () => crypto.randomBytes(8));
    step('TextEncoder', () => new TextEncoder().encode('abc'));
    step('stdout write', () => { process.stdout.write(''); });
    let written;
    const w = new Writable({ write(chunk, enc, cb) { written = chunk; cb(); } });
    step('Writable string', () => { w.write('abc'); return written; });
    const r = new Readable({ read() {} });
    step('Readable push string', () => { r.push('abc'); return r.read(); });
    console.log(rows.join('\\n'));
    consumers.buffer(Readable.from(['ab', Buffer.from('cd')])).then((b) => {
      console.log('consumers.buffer', b.length, b.byteOffset, b.buffer.byteLength);
    });
  `,
};

export default c;
