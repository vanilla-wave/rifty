// node probe.cjs (Node v24.16.0, Linux x64); as a parity case's `code` for the rifty side.
const fs = require('node:fs');
fs.writeFileSync('f', 'abcdef');
const fd = fs.openSync('f', 'r+');
const data = Buffer.from('XYZ');
const values = [
  ['-1', -1],
  ['1.5', 1.5],
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['2**53', 2 ** 53],
  ["'1'", '1'],
  ['true', true],
  ['1n', 1n],
  ['4', 4],
  ['3', 3],
];
const sync = (label, f) => {
  try {
    console.log(label, f());
  } catch (e) {
    console.log(label, e.name, e.code, e.message);
  }
};
const callback = (label, f) => {
  try {
    f((e, n) => console.log(label, 'callback', e?.code, n));
  } catch (e) {
    console.log(label, 'throws', e.name, e.code, e.message);
  }
};
for (const [label, v] of values) {
  sync(`writeSync offset ${label}`, () => fs.writeSync(fd, data, v));
  sync(`writeSync { offset } ${label}`, () => fs.writeSync(fd, data, { offset: v }));
  sync(`writeSync length ${label}`, () => fs.writeSync(fd, data, 0, v));
  callback(`write offset ${label}`, (cb) => fs.write(fd, data, v, cb));
  callback(`write { offset } ${label}`, (cb) => fs.write(fd, data, { offset: v }, cb));
}
