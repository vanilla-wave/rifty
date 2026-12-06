// node probe.cjs (Node v24.16.0, Linux x64, ext4); as a parity case's `code` for the rifty side.
const fs = require('node:fs');
const show = (label, f) => {
  try {
    console.log(label, f());
  } catch (e) {
    console.log(label, e.name, e.code, e.message);
  }
};
fs.writeFileSync('f', 'abcdef');
const fd = fs.openSync('f', 'r+');
show('2**53-1', () => fs.writeSync(fd, 'XY', 2 ** 53 - 1));
show('2**40', () => {
  const n = fs.writeSync(fd, 'XY', 2 ** 40);
  fs.ftruncateSync(fd, 1);
  return n;
});
show('encoding bogus', () => fs.writeSync(fd, 'abcd', null, 'bogus'));
show('encoding empty (as Node: 4)', () => fs.writeSync(fd, 'abcd', null, ''));
show('empty string, encoding bogus', () => fs.writeSync(fd, '', null, 'bogus'));
fs.write(fd, 'abcd', null, 'bogus', (e, n) => console.log('write callback bogus', e?.code, n));
