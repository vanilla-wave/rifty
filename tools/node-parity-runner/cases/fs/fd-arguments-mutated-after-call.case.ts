import type { ParityCase } from '../../src/types.ts';

/**
 * Each `FileHandle` member and each fd/times function PR #728 added or rewrote, with every mutable argument
 * changed right after the call: an options object's fields, a params object's buffer, a buffer list, a
 * `Date`, an iterable of chunks. Node takes them at the call (an iterable: item by item). Not reachable here:
 * a buffer's contents changed after the call (Node races its threadpool: 38/40 mutated, 2/40 not); a buffer
 * detached or shrunk in flight (Node uses the memory taken at the call; rifty refuses, compat ⚠️); a handle's
 * streams in-process (`fs.createReadStream.fd` refused; the guest's row: isolate-host
 * `fixtures/fs-streams/filehandle.cjs`); `truncate`'s `len` and a string written (immutable); `chmod`/`chown`
 * (refused).
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const fsp = fs.promises;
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
  fs.closeSync(fd);
})();
`,
};

export default c;
