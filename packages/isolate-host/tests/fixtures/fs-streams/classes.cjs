// The classes and `fs`'s members of them: names, text, descriptors, every call shape. `<row> => <value>`.
const fs = require('node:fs');
const stream = require('node:stream');
const say = (name, v) => console.log(`${name} => ${v}`);
const attempt = (f) => {
  try {
    return f();
  } catch (e) {
    return `threw ${e.code ?? e.name}: ${e.message}`;
  }
};
fs.writeFileSync('in.txt', 'hello');
for (const k of ['ReadStream', 'WriteStream', 'FileReadStream', 'FileWriteStream']) {
  const d = Object.getOwnPropertyDescriptor(fs, k);
  say(
    `fs.${k}`,
    `${d.enumerable},${d.configurable},${d.get?.name},${d.set?.name},${d.get?.length},${d.set?.length},${fs[k].name},${fs[k].length}`,
  );
}
for (const k of ['createReadStream', 'createWriteStream']) {
  const d = Object.getOwnPropertyDescriptor(fs, k);
  say(`fs.${k}`, `${d.enumerable},${d.configurable},${d.writable},${fs[k].name},${fs[k].length}`);
}
say('FileReadStream', fs.FileReadStream === fs.ReadStream);
say('FileWriteStream', fs.FileWriteStream === fs.WriteStream);
say(
  "require('fs')'s stream names in order",
  Object.keys(fs).filter((k) => /^(File)?(Read|Write)Stream$/.test(k)),
);
for (const [name, C] of [
  ['ReadStream', fs.ReadStream],
  ['WriteStream', fs.WriteStream],
]) {
  say(
    `${name} chain`,
    `${Object.getPrototypeOf(C).name},${Object.getPrototypeOf(C.prototype).constructor.name}`,
  );
  for (const [where, o] of [
    ['', C],
    ['.prototype', C.prototype],
  ])
    for (const k of Reflect.ownKeys(o)) {
      if (k === 'prototype') continue;
      const d = Object.getOwnPropertyDescriptor(o, k);
      const f = (x) =>
        typeof x === 'function' ? `${x.name}/${x.length} ${JSON.stringify(String(x))}` : String(x);
      say(
        `${name}${where}.${String(k)}`,
        `${d.enumerable},${d.configurable},${d.writable} ${'value' in d ? f(d.value) : `${f(d.get)} ${f(d.set)}`}`,
      );
    }
}
const R = fs.ReadStream;
const W = fs.WriteStream;
const body = (rs) =>
  new Promise((done) => {
    let t = '';
    rs.on('data', (c) => {
      t += c;
    })
      .on('close', () => done(t))
      .on('error', (e) => done(e.code));
  });
const wrote = (ws, f) => {
  let errors = '';
  return new Promise((done) =>
    ws
      .on('error', (e) => {
        errors += ` ${e.code}`;
      })
      .on('close', () =>
        setImmediate(() => done(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : `absent${errors}`)),
      ),
  );
};
(async () => {
  say('new R', await body(new R('in.txt')));
  say('R()', await body(R('in.txt')));
  say('createReadStream', await body(fs.createReadStream('in.txt')));
  say('Buffer path', await body(fs.createReadStream(Buffer.from('in.txt'))));
  say('string options', await body(fs.createReadStream('in.txt', 'hex')));
  class SubR extends R {}
  say(
    'extends R',
    `${await body(new SubR('in.txt'))} ${new SubR('in.txt') instanceof stream.Readable}`,
  );
  const applied = Object.create(R.prototype);
  R.apply(applied, ['in.txt']);
  say('R.apply', await body(applied));
  function Legacy(...a) {
    if (!(this instanceof Legacy)) return new Legacy(...a);
    return R.apply(this, a);
  }
  Object.setPrototypeOf(Legacy.prototype, R.prototype);
  say('legacy subclass', await body(Legacy('in.txt')));
  say('W()', await wrote(W('w1').end('a'), 'w1'));
  class SubW extends W {}
  say('extends W', await wrote(new SubW('w2').end('b'), 'w2'));
  const w = Object.create(W.prototype);
  W.apply(w, ['w3']);
  say('W.apply', await wrote(w.end('c'), 'w3'));
  // graceful-fs: `open` on the prototype of a subclass.
  function Graceful(...a) {
    return W.apply(this, a);
  }
  Graceful.prototype = Object.create(W.prototype);
  Graceful.prototype.open = function () {
    fs.open(this.path, this.flags, this.mode, (e, fd) => {
      if (e) {
        if (this.autoClose) this.destroy();
        return void this.emit('error', e);
      }
      this.fd = fd;
      this.emit('open', fd);
    });
  };
  const g = new Graceful('w4');
  say('open overridden', `${g.flags},${g.mode},${g.fd} ${await wrote(g.end('d'), 'w4')}`);
  const bad = new Graceful('no/such/w5');
  say('open overridden, fails', await wrote(bad.end('d'), 'w5'));
  // The setters reach the factories; the classes' own constructors stay.
  fs.ReadStream = function Mine(...a) {
    return { mine: a };
  };
  fs.WriteStream = function Mine(...a) {
    return { mine: a };
  };
  say('fs.ReadStream replaced', JSON.stringify(fs.createReadStream('q', { a: 1 })));
  say('fs.WriteStream replaced', JSON.stringify(fs.createWriteStream('q', 'x')));
  say('File* unmoved', `${fs.FileReadStream === R},${fs.FileWriteStream === W}`);
  fs.FileReadStream = 1;
  say('fs.FileReadStream replaced', `${fs.FileReadStream},${fs.ReadStream === R}`);
  fs.ReadStream = R;
  fs.WriteStream = W;
  say('put back', await body(fs.createReadStream('in.txt')));
  for (const [name, args] of Object.entries({
    'no path': [undefined],
    'number path': [1],
    'NUL path': ['a\0b'],
    'URL string options': ['in.txt', 5],
    'null options': ['in.txt', null],
    'bad encoding': ['in.txt', 'nope'],
    'bad encoding option': ['in.txt', { encoding: 'nope' }],
    'start not a number': ['in.txt', { start: 'x' }],
    'start negative': ['in.txt', { start: -1 }],
    'start fraction': ['in.txt', { start: 1.5 }],
    'end not a number': ['in.txt', { end: 'x' }],
    'start after end': ['in.txt', { start: 3, end: 2 }],
    'fd a string': ['in.txt', { fd: '3' }],
    'fd negative': ['in.txt', { fd: -1 }],
    'fd an object': ['in.txt', { fd: {} }],
    'fs without open': ['in.txt', { fs: {} }],
    'fs without read or write': ['in.txt', { fs: { open() {} } }],
    'fs without close': ['in.txt', { fs: { open() {}, read() {}, write() {} } }],
    'bad signal': ['in.txt', { signal: 'x' }],
    'bad highWaterMark': ['in.txt', { highWaterMark: -1 }],
  }))
    for (const k of ['createReadStream', 'createWriteStream'])
      say(
        `${k} ${name}`,
        attempt(() => {
          const s = fs[k](
            ...(k === 'createWriteStream' && args[0] === 'in.txt' ? ['out.txt', args[1]] : args),
          );
          s.on('error', () => {}).destroy();
          return 'made';
        }),
      );
  say(
    'FileHandle',
    attempt(() => typeof fs.promises.open),
  );
})()
  .then(
    () =>
      new Promise((done) => {
        // A replaced `fs.read` that puts itself back through its `this` (PR #516 review).
        const row = 'a replaced fs.read that puts itself back by `this`';
        const read = fs.read;
        let keys;
        fs.read = function (...a) {
          if (keys === undefined) {
            keys = Object.keys(this).includes('read');
            Object.defineProperty(this, 'read', {
              value: read,
              writable: true,
              configurable: true,
              enumerable: true,
            });
          }
          return Reflect.apply(read, this, a);
        };
        fs.createReadStream('in.txt')
          .on('error', (e) => say(row, `error ${e.code ?? e.name}`))
          .on('close', () => {
            say(row, `${fs.read === read} ${keys}`);
            fs.read = read;
            done();
          })
          .resume();
      }),
  )
  .then(() => {
    const read = fs.read;
    fs.read = undefined;
    say(
      'fs.read not a function: createReadStream',
      attempt(() => {
        fs.createReadStream('in.txt')
          .on('error', () => {})
          .destroy();
        return 'made';
      }),
    );
    fs.read = read;
  })
  .then(() => {
    // Last: a program that froze `fs` (PR #516 review). The streams read its members as they are.
    Object.freeze(fs);
    let read = '';
    fs.createReadStream('in.txt')
      .on('error', (e) => say('frozen fs: createReadStream', `error ${e.code ?? e.name}`))
      .on('data', (c) => {
        read += c;
      })
      .on('close', () => {
        say('frozen fs: createReadStream', read);
        fs.createWriteStream('frozen.txt')
          .on('error', (e) => say('frozen fs: createWriteStream', `error ${e.code ?? e.name}`))
          .end('w', () =>
            say('frozen fs: createWriteStream', fs.readFileSync('frozen.txt', 'utf8')),
          );
      });
  });
