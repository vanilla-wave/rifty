// The core's `process` members as Node's call sites use them (review of PR #471 round 4): a guest
// replaces a member on `process` with a recorder (receiver, argument count, a thrown error), then
// runs the core path that reads it. And the brand checks on empty values through real paths.
// Each row is its own process (`--list`, `--only=<name>`).
const fs = require('node:fs');
const path = require('node:path');
const { Duplex, Readable, Writable, PassThrough, finished } = require('node:stream');

const file = path.join(__dirname, 'p5.txt');
const e2s = (e) =>
  e ? `${e.name}${e.code ? `[${e.code}]` : ''}: ${String(e.message).split('\n')[0]}` : String(e);
const who = (self) =>
  self === undefined
    ? 'undefined'
    : self === globalThis
      ? 'globalThis'
      : self === process
        ? 'process'
        : typeof self;
/** `process[name]` replaced by `make(original)` for `fn`'s run, then restored. */
async function replaced(name, make, fn) {
  const saved = Object.getOwnPropertyDescriptor(process, name);
  const original = process[name];
  Object.defineProperty(process, name, {
    value: make(original),
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (saved) Object.defineProperty(process, name, saved);
    else delete process[name];
  }
}
const settle = () => new Promise((r) => setTimeout(r, 20));
/** A deprecated core method: `ReadStream.prototype.open()` emits DEP0135 through `emitWarning`. */
const openDeprecated = () => {
  const rs = fs.createReadStream(file);
  rs.open();
  rs.destroy();
};
const rows = [
  [
    'emitWarning recorder: receiver, arguments, code (DEP0135)',
    async () => {
      const seen = [];
      await replaced(
        'emitWarning',
        () =>
          function (...args) {
            seen.push(`this=${who(this)} argc=${arguments.length} type=${args[1]} code=${args[2]}`);
          },
        async () => {
          openDeprecated();
          await settle();
        },
      );
      return seen.join(' | ') || 'none';
    },
  ],
  [
    'emitWarning throws',
    () =>
      replaced(
        'emitWarning',
        () => () => {
          throw new Error('guest emitWarning');
        },
        () => {
          try {
            openDeprecated();
            return 'no throw';
          } catch (e) {
            return `threw ${e2s(e)}`;
          }
        },
      ),
  ],
  [
    'nextTick recorder: receiver, arguments',
    async () => {
      const seen = new Set();
      await replaced(
        'nextTick',
        (original) =>
          function (...args) {
            seen.add(`this=${who(this)} fn=${typeof args[0]}`);
            return Reflect.apply(original, process, args);
          },
        async () => {
          await new Promise((resolve) => {
            const r = Readable.from(['a', 'b']);
            r.resume();
            finished(r, resolve);
          });
        },
      );
      return [...seen].sort().join(' | ') || 'none';
    },
  ],
  [
    'nextTick throws',
    () =>
      replaced(
        'nextTick',
        () => () => {
          throw new Error('guest nextTick');
        },
        () => {
          try {
            const w = new Writable({
              write(_c, _e, cb) {
                cb();
              },
            });
            w.write('x');
            w.end();
            return 'no throw';
          } catch (e) {
            return `threw ${e2s(e)}`;
          }
        },
      ),
  ],
  [
    'stdout replaced: a pipe into it does not end it',
    async () => {
      const fake = new PassThrough();
      let ended = false;
      fake.on('finish', () => {
        ended = true;
      });
      fake.resume();
      return replaced(
        'stdout',
        () => fake,
        async () => {
          Readable.from(['x']).pipe(fake);
          await settle();
          return `ended=${ended}`;
        },
      );
    },
  ],
  [
    'Duplex.from(empty Blob)',
    async () => {
      const chunks = [];
      const d = Duplex.from(new Blob([]));
      return new Promise((resolve) => {
        d.on('data', (c) => chunks.push(`${c.constructor.name}:${c.byteLength}`));
        d.on('end', () => resolve(`chunks=[${chunks}] end`));
        d.on('error', (e) => resolve(`error ${e2s(e)}`));
      });
    },
  ],
  [
    'Duplex.from(one-byte Blob)',
    async () => {
      const chunks = [];
      const d = Duplex.from(new Blob(['x']));
      return new Promise((resolve) => {
        d.on('data', (c) => chunks.push(`${c.constructor.name}:${c.byteLength}`));
        d.on('end', () => resolve(`chunks=[${chunks}] end`));
        d.on('error', (e) => resolve(`error ${e2s(e)}`));
      });
    },
  ],
  [
    'fs.createReadStream(empty Uint8Array path)',
    async () => {
      try {
        const rs = fs.createReadStream(new Uint8Array(0));
        return new Promise((resolve) => {
          rs.on('error', (e) => resolve(`error ${e2s(e)}`));
          rs.on('open', () => resolve('open'));
        });
      } catch (e) {
        return `threw ${e2s(e)}`;
      }
    },
  ],
];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
if (process.argv.includes('--list')) for (const [name] of rows) console.log(name);
else
  (async () => {
    fs.writeFileSync(file, 'p5'); // the run's one written file (not on `--list`)
    for (const [name, fn] of rows) {
      if (only !== undefined && name !== only) continue;
      let v;
      try {
        v = await fn();
      } catch (e) {
        v = `threw ${e2s(e)}`;
      }
      console.log(`${name} => ${v}`);
    }
  })();
