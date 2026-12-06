// `node stdio-writable.cjs <row> <stdout|stderr>`: one operation over a stdio object given to Node's
// core, or its `writable` member; a run each (a read of `compose` destroys Node's own stdout).
const { compose, Duplex, PassThrough, Readable, isWritable } = require('node:stream');
const [only, name] = process.argv.slice(2);
const o = process[name];
const e2s = (e) => (e ? (e.code ?? `${e.name}: ${e.message}`) : String(e));
const say = (v) => require('node:fs').writeSync(1, `${only} ${name} => ${v}\n`);
process.on('uncaughtException', (e) => say(`uncaught ${e2s(e)}`));
const read = async (stream) => {
  let n = 0;
  for await (const _ of stream) n++;
  return `ended ${n}`;
};
const wrote = (d, text) =>
  new Promise((done) => {
    d.on('error', (e) => done(`error ${e2s(e)}`));
    d.write(text, (e) => done(`cb ${e2s(e)}`));
  });
const rows = {
  pairShape() {
    const d = Duplex.from({ readable: Readable.from(['x']), writable: o });
    return `${d.readable} ${d.writable}`;
  },
  pairWrite: () => wrote(Duplex.from({ readable: Readable.from(['x']), writable: o }), 'D\n'),
  composeRead: () => read(compose(o)),
  fromRead: () => read(Duplex.from(o)),
  composeWrite: () => wrote(compose(o), 'W\n'),
  composeTwo() {
    const d = compose(new PassThrough(), o);
    return `${d.readable} ${d.writable}`;
  },
  isWritable: () => isWritable(o),
  // The prototype the guest adds (Node's stdout and stderr share their class's; both are pipes here).
  prototype() {
    const EventEmitter = require('node:events');
    const proto = Object.getPrototypeOf(o);
    EventEmitter.prototype.patched = 1;
    const seen = o.patched;
    Reflect.deleteProperty(EventEmitter.prototype, 'patched');
    const keys = [];
    for (const k in o) if (k === 'writable') keys.push(k);
    return [
      o instanceof EventEmitter,
      seen,
      keys.length,
      Object.getOwnPropertyDescriptor(proto, 'writable') === undefined ? 'not own' : 'own',
      Object.hasOwn(proto, 'constructor'),
      require('node:util').inspect(o).includes('writable:'),
    ].join();
  },
  member() {
    const L = [Object.hasOwn(o, 'writable'), Object.keys(o).includes('writable'), o.writable];
    L.push(Reflect.deleteProperty(o, 'writable'), o.writable);
    for (const v of [0, 'x']) {
      o.writable = v;
      L.push(o.writable, isWritable(o));
    }
    Object.defineProperty(o, 'writable', { value: 5, configurable: true });
    L.push(o.writable, Reflect.deleteProperty(o, 'writable'), o.writable);
    return L.join();
  },
};
(async () => {
  let v;
  try {
    v = await Promise.race([
      rows[only](),
      new Promise((r) => setTimeout(r, 1000, 'does not settle')),
    ]);
  } catch (e) {
    v = `threw ${e2s(e)}`;
  }
  say(v);
  process.exit(0);
})();
