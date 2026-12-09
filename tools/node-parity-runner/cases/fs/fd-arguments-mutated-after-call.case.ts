import type { ParityCase } from '../../src/types.ts';

/**
 * Each `FileHandle` member and each fd/times function PR #728 added or rewrote, with every mutable argument
 * changed right after the call: an options object's fields, a params object's buffer, a buffer list, a
 * `Date`, an iterable of chunks. Node takes them at the call (an iterable: item by item). Not reachable here:
 * a buffer's contents changed after the call (Node races its threadpool: 38/40 mutated, 2/40 not); a buffer
 * detached or shrunk below the request in flight (Node: the memory kept, `EFAULT` or zeros by the buffer's kind;
 * rifty refuses, compat ⚠️; a range left intact or a zero-length request is a row here); a handle's
 * streams in-process (`fs.createReadStream.fd` refused; the guest's row: isolate-host
 * `fixtures/fs-streams/filehandle.cjs`); `truncate`'s `len` and a string written (immutable); `chmod`/`chown`
 * (refused).
 * Pooled buffers: an allocation after the call (never a held range) and each member's pool spend; a pooled
 * buffer's contents changed after the call races as any other. Not here: callback `readFile` of an fd and
 * `readFileSync` of an fd from an offset (their stores, main's: backlog `runtime-js/fs-js-layer-from-node-sources`).
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const fsp = fs.promises;
// The module's Buffer: the same-realm runner's global is the host's.
const { Buffer } = require('node:buffer');
const say = (...a) => console.log(a.join(' '));
const fresh = (name, text = 'abcdefgh') => { fs.writeFileSync(name, text); return name; };
const text = (name) => fs.readFileSync(name, 'latin1');
const times = (name) => { const st = fs.statSync(name); return st.atimeMs + ' ' + st.mtimeMs; };
(async () => {
  let fh = await fsp.open(fresh('w'), 'r+');
  let o = { offset: 0, length: 2, position: 1 };
  let p = fh.write(Buffer.from('XYZ'), o); o.length = 3; o.position = 4; o.offset = 1;
  say('handle write options', (await p).bytesWritten, text('w'));
  let arr = [Buffer.from('XY'), Buffer.from('Z')];
  p = fh.writev(arr, 0); arr.push(Buffer.from('W')); arr[0] = Buffer.from('Q');
  say('handle writev list', (await p).bytesWritten, text('w'));
  let b = Buffer.alloc(4, 0x2e); o = { offset: 1, length: 2, position: 3 };
  p = fh.read(b, o); o.offset = 0; o.length = 4; o.position = 0;
  say('handle read options', (await p).bytesRead, b.toString('latin1'));
  const pb = Buffer.alloc(4, 0x2e); o = { buffer: pb, offset: 1, length: 2, position: 3 };
  p = fh.read(o); o.buffer = Buffer.alloc(1); o.length = 4; o.position = 0;
  const r = await p;
  say('handle read params', r.bytesRead, r.buffer === pb, pb.toString('latin1'));
  arr = [Buffer.alloc(2), Buffer.alloc(2)];
  const first = arr[0];
  p = fh.readv(arr, 2); arr[0] = Buffer.alloc(2); arr.push(Buffer.alloc(3));
  const rv = await p;
  say('handle readv list', rv.bytesRead, rv.buffers === arr, first.toString('latin1'), arr[1].toString('latin1'), arr.length);
  o = { encoding: 'hex' };
  p = fh.readFile(o); o.encoding = 'utf8';
  say('handle readFile options', await p);
  o = { bigint: true };
  p = fh.stat(o); o.bigint = false;
  say('handle stat options', typeof (await p).size);
  let a = new Date(1e12), m = new Date(2e12);
  p = fh.utimes(a, m); a.setTime(3e12); m.setTime(4e12);
  await p;
  say('handle utimes dates', times('w'));
  await fh.close();

  fh = await fsp.open(fresh('f', ''), 'r+');
  o = { encoding: 'hex' };
  p = fh.writeFile('4142', o); o.encoding = 'utf8';
  await p;
  say('handle writeFile options', text('f'));
  await fh.close();
  fh = await fsp.open(fresh('f', ''), 'r+');
  arr = ['a', 'b'];
  p = fh.writeFile(arr); arr.push('c'); arr[0] = 'z';
  await p;
  say('handle writeFile list', text('f'));
  await fh.close();
  fh = await fsp.open(fresh('f', ''), 'a');
  arr = ['a', 'b'];
  p = fh.appendFile(arr); arr.push('c'); arr[1] = 'y';
  await p;
  say('handle appendFile list', text('f'));
  await fh.close();

  const fd = fs.openSync(fresh('t'), 'r+');
  for (const [name, call] of [
    ['futimes', (x, y, cb) => fs.futimes(fd, x, y, cb)],
    ['utimes', (x, y, cb) => fs.utimes('t', x, y, cb)],
    ['lutimes', (x, y, cb) => fs.lutimes('t', x, y, cb)],
    ['promises.utimes', (x, y, cb) => fsp.utimes('t', x, y).then(() => cb(), cb)],
    ['promises.lutimes', (x, y, cb) => fsp.lutimes('t', x, y).then(() => cb(), cb)],
  ]) {
    a = new Date(1e12); m = new Date(2e12);
    await new Promise((done) => { call(a, m, done); a.setTime(3e12); m.setTime(4e12); });
    say(name + ' dates', times('t'));
  }
  o = { offset: 0, length: 2, position: 1 };
  let n = await new Promise((done) => { fs.write(fd, Buffer.from('XYZ'), o, (e, k) => done(k)); o.length = 3; o.position = 4; });
  say('write options', n, text('t'));
  b = Buffer.alloc(4, 0x2e); o = { offset: 1, length: 2, position: 3 };
  n = await new Promise((done) => { fs.read(fd, b, o, (e, k) => done(k)); o.offset = 0; o.length = 4; o.position = 0; });
  say('read options', n, b.toString('latin1'));
  const pb2 = Buffer.alloc(4, 0x2e); o = { buffer: pb2, offset: 1, length: 2, position: 3 };
  n = await new Promise((done) => { fs.read(fd, o, (e, k, buf) => done([k, buf === pb2])); o.buffer = Buffer.alloc(1); o.length = 4; });
  say('read params', n[0], n[1], pb2.toString('latin1'));
  arr = [Buffer.from('XY'), Buffer.from('Z')];
  n = await new Promise((done) => { fs.writev(fd, arr, 0, (e, k) => done(k)); arr.push(Buffer.from('W')); arr[0] = Buffer.from('Q'); });
  say('writev list', n, text('t'));
  arr = [Buffer.alloc(2), Buffer.alloc(2)];
  const f2 = arr[0];
  n = await new Promise((done) => { fs.readv(fd, arr, 2, (e, k, bufs) => done([k, bufs === arr])); arr[0] = Buffer.alloc(2); arr.push(Buffer.alloc(3)); });
  say('readv list', n[0], n[1], f2.toString('latin1'), arr[1].toString('latin1'), arr.length);
  // A buffer changed in flight, its requested range intact: a zero-length request, a grown buffer, one shrunk
  // above the range, and a DataView.
  fs.writeFileSync('t', 'abcdefgh');
  b = new Uint8Array(4);
  n = await new Promise((done) => { fs.write(fd, b, 0, 0, 0, (e, k) => done(e ? e.name : k)); b.buffer.transfer(); });
  say('zero-length write, transferred', n, text('t'));
  b = new Uint8Array(4);
  n = await new Promise((done) => { fs.read(fd, b, 0, 0, 0, (e, k) => done(e ? e.name : k)); b.buffer.transfer(); });
  say('zero-length read, transferred', n);
  let ab = new ArrayBuffer(4, { maxByteLength: 8 });
  b = new Uint8Array(ab);
  n = await new Promise((done) => { fs.read(fd, b, 0, 2, 0, (e, k) => done(e ? e.name : k)); ab.resize(8); });
  say('read, buffer grown', n, Buffer.from(ab).toString('latin1'));
  ab = new ArrayBuffer(8, { maxByteLength: 8 });
  b = new Uint8Array(ab); b.set([81, 82]);
  fh = await fsp.open('t', 'r+');
  p = fh.write(b, 0, 2, 0); ab.resize(4);
  say('handle write, shrunk above the range', await p.then((r) => r.bytesWritten, (e) => e.name), text('t'));
  const dv = new DataView(new ArrayBuffer(4));
  n = await new Promise((done) => { fs.read(fd, dv, 0, 4, 4, (e, k) => done(e ? e.name : k)); });
  say('read into a DataView', n, Buffer.from(dv.buffer).toString('latin1'));
  await fh.close();
  // Pooled buffers (\`Buffer.from\`, \`allocUnsafe\` under half the pool): allocations after the call never
  // reach a held range; what each member spends of the pool; a handle's \`readFile\` result, its own store.
  // The same-realm runner's cases share one pool (Node: a fresh process): each spend is counted on a fresh slab.
  const endSlab = () => {
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
  };
  const next = () => Buffer.allocUnsafe(1).byteOffset;
  const flood = () => { for (let i = 0; i < 64; i++) Buffer.from('zzzzzzzz'); };
  const spent = async (label, run) => { endSlab(); const at = next(); const out = await run(); say(label, 'spends', next() - at - 8, out ?? ''); };
  fs.writeFileSync('t', 'abcdefgh');
  b = Buffer.from('PQ');
  n = await new Promise((done) => { fs.write(fd, b, 0, 2, 0, (e, k) => done(k)); flood(); });
  say('write pooled, allocations after', n, text('t'));
  b = Buffer.allocUnsafe(4).fill(0x2e);
  n = await new Promise((done) => { fs.read(fd, b, 1, 2, 4, (e, k) => done(k)); flood(); });
  say('read pooled, allocations after', n, b.toString('latin1'));
  arr = [Buffer.from('R'), Buffer.from('S')];
  n = await new Promise((done) => { fs.writev(fd, arr, 2, (e, k) => done(k)); flood(); });
  say('writev pooled, allocations after', n, text('t'));
  arr = [Buffer.allocUnsafe(1), Buffer.allocUnsafe(2)];
  n = await new Promise((done) => { fs.readv(fd, arr, 5, (e, k) => done(k)); flood(); });
  say('readv pooled, allocations after', n, arr.map((x) => x.toString('latin1')).join('|'));
  fh = await fsp.open('t', 'r+');
  p = fh.write(Buffer.from('TU'), 0, 2, 6); flood();
  say('handle write pooled, allocations after', (await p).bytesWritten, text('t'));
  b = Buffer.allocUnsafe(3).fill(0x2e);
  p = fh.read(b, 0, 3, 0); flood();
  say('handle read pooled, allocations after', (await p).bytesRead, b.toString('latin1'));
  arr = [Buffer.from('V'), Buffer.from('W')];
  p = fh.writev(arr, 0); flood();
  say('handle writev pooled, allocations after', (await p).bytesWritten, text('t'));
  arr = [Buffer.allocUnsafe(2), Buffer.allocUnsafe(1)];
  p = fh.readv(arr, 1); flood();
  say('handle readv pooled, allocations after', (await p).bytesRead, arr.map((x) => x.toString('latin1')).join('|'));
  await spent('write string', () => new Promise((done) => fs.write(fd, 'ab', 0, (e, k) => done(k))));
  await spent('write string hex', () => new Promise((done) => fs.write(fd, '6364', 0, 'hex', (e, k) => done(k))));
  await spent('writeSync string', () => fs.writeSync(fd, 'ef', 0));
  await spent('writev', () => new Promise((done) => fs.writev(fd, [b, b], 0, (e, k) => done(k))));
  await spent('readv', () => new Promise((done) => fs.readv(fd, [b, b], 0, (e, k) => done(k))));
  await spent('handle writev', async () => (await fh.writev([b, b], 0)).bytesWritten);
  await spent('handle readv', async () => (await fh.readv([b, b], 0)).bytesRead);
  await spent('read no buffer', () => new Promise((done) => fs.read(fd, (e, k, buf) => done(buf.length + ' ' + buf.byteOffset))));
  const shape = (d) => d.length + ' ' + d.byteOffset + ' ' + d.buffer.byteLength;
  const rfd = fs.openSync('t', 'r');
  await spent('readFileSync fd', () => shape(fs.readFileSync(rfd)));
  fs.closeSync(rfd);
  for (const [name, o] of [['no options', undefined], ['{}', {}], ['encoding null', { encoding: null }], ["'utf-8'", 'utf-8'], ['latin1', 'latin1']]) {
    await spent('writeFileSync fd string, ' + name, () => fs.writeFileSync(fd, 'a', o));
    await spent('appendFileSync fd string, ' + name, () => fs.appendFileSync(fd, 'a', o));
    await spent('writeFileSync path string, ' + name, () => fs.writeFileSync('u', 'a', o));
  }
  await spent('writeFile fd string', () => new Promise((done) => fs.writeFile(fd, 'gh', () => done())));
  await spent('handle write string', async () => (await fh.write('ij', 0)).bytesWritten);
  await spent('handle write string latin1', async () => (await fh.write('kl', 0, 'latin1')).bytesWritten);
  await spent('handle read no buffer', async () => { const x = await fh.read(); return x.buffer.length + ' ' + x.buffer.byteOffset; });
  let rh = await fsp.open('t', 'r');
  await spent('handle readFile', async () => shape(await rh.readFile()));
  await spent('handle readFile at its end', async () => shape(await rh.readFile()));
  await rh.close();
  rh = await fsp.open('t', 'r');
  await spent('handle readFile latin1', async () => await rh.readFile('latin1'));
  await rh.close();
  await spent('handle writeFile string', () => fh.writeFile('mn'));
  await spent('handle appendFile string', () => fh.appendFile('op'));
  say('pooled file', text('t'));
  await fh.close();
  fs.closeSync(fd);
})();
`,
};

export default c;
