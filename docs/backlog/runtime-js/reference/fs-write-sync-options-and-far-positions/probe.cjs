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
show(
  '{ position: 1 }',
  () => fs.writeSync(fd, Buffer.from('XY'), { position: 1 }) + fs.readFileSync('f', 'utf8'),
);
show('{}', () => fs.writeSync(fd, Buffer.from('XY'), {}) + fs.readFileSync('f', 'utf8'));
show(
  '{ offset, length, position }',
  () =>
    fs.writeSync(fd, Buffer.from('XY'), { offset: 1, length: 1, position: 0 }) +
    fs.readFileSync('f', 'utf8'),
);
show('2**53-1', () => fs.writeSync(fd, 'XY', 2 ** 53 - 1));
show('2**40', () => {
  const n = fs.writeSync(fd, 'XY', 2 ** 40);
  fs.ftruncateSync(fd, 1);
  return n;
});
