// `node stdio-receivers.cjs <op> <shape> <stdout|stderr|stdin>`: a stdio object's `writable` (stdin's `readable`)
// through each receiver shape a program makes of it, and through each prototype of its chain; a run each
// (PR #516 review: receivers that inherit from stdout). `list`: every row.
'use strict';
const { Duplex, Readable, Writable, finished } = require('node:stream');
const NAMES = ['stdout', 'stderr', 'stdin'];
const SHAPES = {
  exact: (o) => o,
  create: (o) => Object.create(o),
  setPrototypeOf: (o) => Object.setPrototypeOf({}, o),
  proxy: (o) => new Proxy(o, {}),
  proxyBound: (o) =>
    new Proxy(o, {
      get(t, k) {
        const v = Reflect.get(t, k, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    }),
  descriptors: (o) => Object.create(Object.getPrototypeOf(o), Object.getOwnPropertyDescriptors(o)),
  assign: (o) => Object.assign(Object.create(Object.getPrototypeOf(o)), o),
};
const member = (name) => (name === 'stdin' ? 'readable' : 'writable');
const e2s = (e) => (e ? (e.code ?? e.name) : String(e));
const at = (o, depth) => {
  let p = o;
  for (let i = 0; i < depth; i++) p = Object.getPrototypeOf(p);
  return p;
};
const OPS = {
  read: (s, o, m) => [s[m], o[m]],
  // Set through the shape: what the object and the other stdio objects then read.
  set(s, o, m) {
    s[m] = false;
    const after = NAMES.map((n) => process[n][member(n)]);
    s[m] = true;
    return [...after, o[m]];
  },
  finished: (s) =>
    new Promise((done) => {
      finished(s, (e) => done(`cb ${e2s(e)}`));
      process.on('exit', () => done('pending'));
    }),
  pairWrite: (s, o, m) =>
    m === 'readable'
      ? 'not a writable'
      : new Promise((done) => {
          const d = Duplex.from({ readable: Readable.from(['x']), writable: s });
          d.on('error', (e) => done(`error ${e2s(e)}`));
          d.write('K\n', (e) => done(`cb ${e2s(e)}`));
        }),
  // A core stream of the program's own whose prototype it set to the object: its state is its own.
  ownState(s, o, m) {
    const C =
      m === 'writable'
        ? class extends Writable {
            _write(c, e, cb) {
              cb();
            }
          }
        : class extends Readable {
            _read() {}
          };
    const x = new C();
    Object.setPrototypeOf(C.prototype, o);
    x[m] = false;
    return [x[m], o[m]];
  },
  // A core state behind a getter of its own, below the object: how often the accessor reads it, get and set.
  stateReads(s, o, m) {
    const key = m === 'writable' ? '_writableState' : '_readableState';
    const state = (
      m === 'writable'
        ? new Writable({
            write(c, e, cb) {
              cb();
            },
          })
        : new Readable({ read() {} })
    )[key];
    let reads = 0;
    const x = Object.create(o, {
      [key]: {
        get() {
          reads++;
          return state;
        },
      },
    });
    const got = x[m];
    const afterGet = reads;
    reads = 0;
    x[m] = false;
    return [got, afterGet, reads, state[m]];
  },
  // The object's accessor over each stdio object as the receiver.
  cross: (s, o, m) => NAMES.map((n) => Reflect.get(o, m, process[n])),
  ...Object.fromEntries(
    [1, 2, 3].flatMap((depth) => [
      [
        `set${depth}`,
        (s, o, m) => {
          at(o, depth)[m] = false;
          return [o[m], Object.hasOwn(at(o, depth), m)];
        },
      ],
      [
        `delete${depth}`,
        (s, o, m) => {
          let v;
          try {
            v = delete at(o, depth)[m];
          } catch (e) {
            v = e.name;
          }
          return [v, o[m]];
        },
      ],
    ]),
  ),
};
const ROWS = Object.keys(OPS).flatMap((op) =>
  (/^(?:(?:set|delete)\d|ownState|stateReads|cross)$/.test(op)
    ? ['exact']
    : Object.keys(SHAPES)
  ).flatMap((shape) => NAMES.map((name) => [op, shape, name])),
);
const [op, shape, name] = process.argv.slice(2);
if (op === 'list') console.log(JSON.stringify(ROWS));
else {
  const o = process[name];
  const say = (v) => require('node:fs').writeSync(1, `${op} ${shape} ${name} => ${v}\n`);
  let said = false;
  const once = (v) => {
    if (!said) say(v);
    said = true;
  };
  process.on('exit', () => once('pending'));
  (async () => {
    try {
      once(String(await OPS[op](SHAPES[shape](o), o, member(name))));
    } catch (e) {
      once(`threw ${e2s(e)}`);
    }
  })();
}
