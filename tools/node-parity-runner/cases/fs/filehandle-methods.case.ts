import type { ParityCase } from '../../src/types.ts';

/**
 * `fs.promises.open`'s `FileHandle`: its shape, each method's positions (a handle's offset, a position given,
 * `O_APPEND`, a sparse write), `fs.promises.readFile`/`writeFile`/`appendFile` given a handle (from its offset,
 * no truncation), close (`'close'`, refs held by a running operation, `fd` -1, a second close), use after close
 * (`EBADF 'file closed'` named by the operation), `await using`, errors of the open.
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const { open } = fs.promises;
const err = (e) => e ? [e.constructor.name, e.code, e.syscall, e.message].join('|') : 'none';
(async () => {
  fs.writeFileSync('f', 'abcdef');
  const fh = await open('f', 'r+');
  console.log('shape', fh.constructor.name, typeof fh.fd, fh instanceof require('events'), Object.keys(fh).join(','), typeof fh[Symbol.asyncDispose]);
  console.log('proto', Object.getOwnPropertyNames(Object.getPrototypeOf(fh)).sort().join(','));
  const b = Buffer.alloc(4);
  console.log('read', JSON.stringify(await fh.read(b, 0, 2, 1)).length, (await fh.read(b, 0, 2, 1)).bytesRead, b.toString('latin1', 0, 2));
  console.log('read pos', (await fh.read(b, 0, 3, null)).bytesRead, b.toString('latin1', 0, 3), (await fh.read(b, 0, 4)).bytesRead, b.toString('latin1'));
  const r0 = await fh.read(); console.log('read default', r0.bytesRead, r0.buffer.length, r0.buffer.toString('latin1', 0, r0.bytesRead));
  const r1 = await fh.read({ buffer: Buffer.alloc(3), position: 2 }); console.log('read opts', r1.bytesRead, r1.buffer.toString());
  const w = await fh.write(Buffer.from('XY'), 0, 2, 1); console.log('write', w.bytesWritten, w.buffer.toString(), fs.readFileSync('f', 'latin1'));
  const ws = await fh.write('ZZ', 10); console.log('write str', ws.bytesWritten, ws.buffer, JSON.stringify(fs.readFileSync('f', 'latin1')));
  console.log('stat', (await fh.stat()).size, typeof (await fh.stat({ bigint: true })).size);
  await fh.truncate(3); console.log('truncate', fs.readFileSync('f', 'latin1'));
  console.log('sync', await fh.sync(), await fh.datasync());
  console.log('readFile', await fh.readFile('utf8'), JSON.stringify(await fh.readFile()));
  await fh.writeFile('hello'); console.log('writeFile', fs.readFileSync('f', 'latin1'));
  await fh.appendFile('!'); console.log('appendFile', fs.readFileSync('f', 'latin1'));
  const wv = await fh.writev([Buffer.from('1'), Buffer.from('23')], 0); console.log('writev', wv.bytesWritten, wv.buffers.length, fs.readFileSync('f', 'latin1'));
  const rv = await fh.readv([Buffer.alloc(2), Buffer.alloc(2)], 1); console.log('readv', rv.bytesRead, rv.buffers.map(String).join('/'));
  let closed = 0; fh.on('close', () => closed++);
  const p = fh.close(); console.log('close', p instanceof Promise, fh.fd, closed, fh.close() === p);
  console.log('closed', await p, closed, fh.fd);
  for (const [n, f] of [['read', () => fh.read(Buffer.alloc(1), 0, 1, 0)], ['write', () => fh.write('a')], ['stat', () => fh.stat()], ['readFile', () => fh.readFile()], ['truncate', () => fh.truncate()]]) {
    try { await f(); console.log('after close', n, 'ok'); } catch (e) { console.log('after close', n, err(e)); }
  }
  console.log('close again', await fh.close(), closed);
  // close while pending
  const fh2 = await open('f', 'r');
  const pend = fh2.readFile('latin1'); const c2 = fh2.close();
  console.log('pending', await pend.then((v) => v, err), await c2, fh2.fd);
  // errors
  for (const [p, fl] of [['missing', 'r'], ['.', 'w'], ['f', 'wx']]) { try { await open(p, fl); } catch (e) { console.log('open err', p, fl, err(e)); } }
  const ro = await open('f'); try { await ro.write('x'); } catch (e) { console.log('ro write', err(e)); } await ro.close();
  // fs.promises.readFile / writeFile with a handle
  const h3 = await open('f', 'r+'); await fs.promises.writeFile(h3, 'AB'); console.log('promises.writeFile handle', fs.readFileSync('f', 'latin1'), await fs.promises.readFile(h3, 'latin1'));
  await fs.promises.appendFile(h3, 'C'); console.log('promises.appendFile handle', fs.readFileSync('f', 'latin1'));
  await h3.close();
  { await using h4 = await open('f'); console.log('using', typeof h4.fd); }
  const a = await open('g', 'a'); await a.write('one'); await a.write('two', 0); console.log('append fd', fs.readFileSync('g', 'latin1')); await a.close();
  const sparse = await open('s', 'w'); await sparse.write('x', 4); console.log('sparse', JSON.stringify(fs.readFileSync('s', 'latin1'))); await sparse.close();
  // concurrent ops on one handle
  const c = await open('h', 'w+'); await Promise.all([c.write('aa'), c.write('bb'), c.write('cc')]); console.log('concurrent', [...fs.readFileSync('h', 'latin1')].sort().join('')); await c.close();
  console.log('mode arg', (await (await open('f', 'r', 0o644)).close()));
})();
`,
};

export default c;
