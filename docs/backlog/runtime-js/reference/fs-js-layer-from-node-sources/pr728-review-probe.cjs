const fs = require('node:fs');
const err = (e) => (e ? [e.constructor.name, e.code, e.syscall, e.message].join('|') : 'none');
const t = (n, f) => {
  try {
    const r = f();
    console.log(n, '=>', r === undefined ? 'undefined' : JSON.stringify(r));
  } catch (e) {
    console.log(n, '=> throws', err(e));
  }
};
const cb = (n, f) =>
  new Promise((res) => {
    try {
      f((...a) => {
        console.log(
          n,
          '=> cb',
          a.length,
          err(a[0]),
          a
            .slice(1)
            .map((x) => (Array.isArray(x) ? 'array' : typeof x))
            .join(','),
        );
        res();
      });
    } catch (e) {
      console.log(n, '=> throws', err(e));
      res();
    }
  });
(async () => {
  fs.writeFileSync('f', 'abcdef');
  t('1 writeFileSync(-1)', () => fs.writeFileSync(-1, 'x'));
  t('1 appendFileSync(-1)', () => fs.appendFileSync(-1, 'x'));
  await cb('2 writeFile(-1, cb)', (c) => fs.writeFile(-1, 'x', c));
  await cb('2 appendFile(-1, cb)', (c) => fs.appendFile(-1, 'x', c));
  t('3 writeSync(999, bad offset)', () => fs.writeSync(999, Buffer.from('a'), -1));
  t('3 futimesSync(999, bad time)', () => fs.futimesSync(999, {}, 1));
  await cb('3 ftruncate(999, "x")', (c) => fs.ftruncate(999, 'x', c));
  t('4 fstatSync(-1.5)', () => fs.fstatSync(-1.5));
  t('4 fstatSync(1n)', () => fs.fstatSync(1n));
  t('5 fchmodSync(-1)', () => fs.fchmodSync(-1, 0o644));
  const fd = fs.openSync('f', 'r+');
  t('6 readvSync(position 1.5)', () => fs.readvSync(fd, [Buffer.alloc(2)], 1.5));
  t('7 readvSync([])', () => fs.readvSync(fd, []));
  await cb('8 readv(999, cb)', (c) => fs.readv(999, [Buffer.alloc(1)], c));
  await cb('8 writev(999, cb)', (c) => fs.writev(999, [Buffer.alloc(1)], c));
  const fh = await fs.promises.open('f', 'r+');
  await fh.write('ab', 0, 'bogus').then(
    (r) => console.log('9 fh.write bogus encoding =>', r.bytesWritten),
    (e) => console.log('9 fh.write bogus encoding => rejects', err(e)),
  );
  await fs.promises.open('f', 'bogus').then(
    (h) => {
      console.log('9 open flags bogus => opens');
      return h.close();
    },
    (e) => console.log('9 open flags bogus => rejects', err(e)),
  );
  await fs.promises.open('f', 'r', 'abc').then(
    (h) => {
      console.log('9 open mode abc => opens');
      return h.close();
    },
    (e) => console.log('9 open mode abc => rejects', err(e)),
  );
  const d = fs.mkdtempDisposableSync('tmp-');
  console.log(
    '10 mkdtempDisposableSync proto =>',
    Object.getPrototypeOf(d) === Object.prototype
      ? 'Object.prototype'
      : String(Object.getPrototypeOf(d)),
  );
  d.remove();
  const { port1 } = new MessageChannel();
  try {
    port1.postMessage(fh, [fh]);
    console.log('11 postMessage(fh, [fh]) => sent', fh.fd);
  } catch (e) {
    console.log('11 postMessage(fh, [fh]) => throws', err(e));
  }
  port1.close();
  t('12 fstatSync(1)', () => typeof fs.fstatSync(1).size);
  t('12 futimesSync(1)', () => fs.futimesSync(1, 1, 1));
  t('12 ftruncateSync(1)', () => fs.ftruncateSync(1));
  t('13 cpSync dir without recursive', () => {
    fs.mkdirSync('dd', { recursive: true });
    fs.cpSync('dd', 'ee');
  });
  await fh.close().catch(() => {});
  fs.closeSync(fd);
})();
