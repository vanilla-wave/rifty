// The members the guest's stream objects carry, read and written through other receivers, and their descriptors.
const fs = require('node:fs');
const { Writable, Readable } = require('node:stream');
const out = [];
const ended = new Writable({
  write(c, e, cb) {
    cb();
  },
});
ended.end();
const live = new Writable();
const ws = fs.createWriteStream('n1.txt');
const desc = (o, m) => {
  for (let p = o; p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, m);
    if (d) return d;
  }
};
for (const [n, o, m] of [
  ['stdout', process.stdout, 'writable'],
  ['ws', ws, 'writable'],
  ['ws', ws, 'closed'],
  ['ws', ws, 'writableFinished'],
  ['stdin', process.stdin, 'readable'],
]) {
  const d = desc(o, m);
  for (const [rn, r] of [
    ['ended', ended],
    ['live', live],
    ['readable', new Readable()],
    ['{}', {}],
    ['null', null],
    ['undefined', undefined],
    ['1', 1],
    ['proto', fs.WriteStream.prototype],
    ['inherits', Object.create(fs.WriteStream.prototype)],
  ]) {
    let v;
    try {
      v = String(d.get.call(r));
    } catch (e) {
      v = e.name;
    }
    out.push(`${n}.${m} ${rn} => ${v}`);
  }
  out.push(
    `${n}.${m} desc => ${[d.enumerable, d.configurable, typeof d.set, d.get.name, d.get.length, d.set?.name, d.set?.length]}`,
  );
  if (d.set) {
    const w = new Writable();
    try {
      d.set.call(m === 'readable' ? new Readable() : w, false);
      out.push(`${n}.${m} set => ${w.writable}`);
    } catch (e) {
      out.push(`set ${e.name}`);
    }
    try {
      d.set.call(null, false);
      out.push('set null ok');
    } catch (e) {
      out.push(`${n}.${m} set null => ${e.name}`);
    }
    const t = {};
    d.set.call(t, 5);
    out.push(`${n}.${m} set {} => ${JSON.stringify(t)}`);
  } else {
    try {
      (() => {
        'use strict';
        o[m] = 1;
      })();
      out.push('assign ok');
    } catch (e) {
      out.push(`${n}.${m} assign => ${e.name}`);
    }
  }
}
console.log(out.join('\n'));
process.exit(0);
