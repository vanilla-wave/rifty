import type { ParityCase } from '../../src/types.ts';

/**
 * fs and the Buffer pool (`lib/fs.js`): `readFileSync` hands a pool slice (`Buffer.allocUnsafe(size)`),
 * a non-utf8 encoding spends the pool as Node's, utf8 reads and writes natively; callback/promise
 * `readFile` and ReadStream chunks are their own stores. Filling the whole slab through any pooled
 * Buffer's `.buffer` (`smash`) never reaches a stored file — a sync write's bytes are copied — but it
 * does reach a read result (a slab view) and the bytes of a write Node takes later (`writeFile`,
 * `promises.writeFile`, a WriteStream: `Buffer.from(string)` read at the write).
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const fsp = require('node:fs/promises');
    const { Buffer } = require('node:buffer');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    const smash = () => new Uint8Array(Buffer.allocUnsafe(1).buffer).fill(0x7a);
    const next = () => Buffer.allocUnsafe(1).byteOffset;
    const show = (label, b) => console.log(label, b.length, b.byteOffset, b.buffer.byteLength);
    fs.writeFileSync('s1', Buffer.alloc(168, 1));
    fs.writeFileSync('s2', Buffer.alloc(178, 2));
    fs.writeFileSync('edge', Buffer.alloc(4095, 3));
    fs.writeFileSync('big', Buffer.alloc(4096, 4));
    fs.writeFileSync('empty', '');
    console.log('start', next());
    show('readFileSync s1', fs.readFileSync('s1'));
    show('readFileSync s2', fs.readFileSync('s2'));
    show('readFileSync 4095', fs.readFileSync('edge'));
    show('readFileSync 4096', fs.readFileSync('big'));
    show('readFileSync empty', fs.readFileSync('empty'));
    const fd = fs.openSync('s1', 'r');
    show('readFileSync fd', fs.readFileSync(fd));
    fs.closeSync(fd);
    fs.readFileSync('s1', 'latin1');
    console.log('latin1 read spends', next());
    fs.readFileSync('s1', 'utf8');
    console.log('utf8 read spends', next());
    fs.readFileSync('s1', { encoding: 'utf-8' });
    console.log('utf-8 read spends', next());
    fs.writeFileSync('a', 'abc');
    console.log('utf8 write spends', next());
    smash();
    console.log('writeFileSync utf8', fs.readFileSync('a', 'latin1'));
    fs.writeFileSync('b', 'abc', 'latin1');
    console.log('latin1 write spends', next());
    smash();
    console.log('writeFileSync latin1', fs.readFileSync('b', 'latin1'));
    fs.writeFileSync('h', '616263', 'hex');
    smash();
    console.log('writeFileSync hex', fs.readFileSync('h', 'latin1'));
    fs.appendFileSync('b', 'de', 'latin1');
    smash();
    console.log('appendFileSync latin1', fs.readFileSync('b', 'latin1'));
    fs.appendFileSync('a', 'de');
    smash();
    console.log('appendFileSync utf8', fs.readFileSync('a', 'latin1'));
    const wfd = fs.openSync('c', 'w');
    fs.writeSync(wfd, 'abc');
    console.log('writeSync string spends', next());
    smash();
    fs.closeSync(wfd);
    console.log('writeSync string', fs.readFileSync('c', 'latin1'));
    const r = fs.readFileSync('a');
    smash();
    console.log('read result is a slab view', r.toString('latin1'), fs.readFileSync('a', 'latin1'));
    fs.writeFile('d', 'abc', () => {
      console.log('writeFile', fs.readFileSync('d', 'latin1'));
      fsp.writeFile('e', 'abc').then(() => {
        console.log('promises.writeFile', fs.readFileSync('e', 'latin1'));
        const ws = fs.createWriteStream('f');
        ws.write('abc');
        smash();
        ws.end(() => {
          console.log('WriteStream', fs.readFileSync('f', 'latin1'));
          fs.readFile('s1', (err, d) => {
            show('readFile', d);
            fsp.readFile('s1').then((d) => {
              show('promises.readFile', d);
              fs.createReadStream('s1').on('data', (d) => show('ReadStream chunk', d));
            });
          });
        });
      });
      smash();
    });
    smash();
  `,
};

export default c;
