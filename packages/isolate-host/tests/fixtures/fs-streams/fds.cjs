// `node fds.cjs <case>`: a stream over a standard descriptor, stdin empty.
const fs = require('node:fs');
const say = (...a) => fs.writeSync(2, `${a.join(' ')}\n`);
const heard = (s) => {
  for (const n of ['open', 'data', 'end', 'finish', 'error', 'close'])
    s.on(n, (a) =>
      say(
        n,
        n === 'error'
          ? `${a.code ?? a.name}/${a.syscall ?? a.feature}`
          : n === 'open'
            ? typeof a
            : (a ?? ''),
      ),
    );
  return s;
};
const CASES = {
  stdin: () => heard(fs.createReadStream('', { fd: 0 })),
  // graceful-fs's `gracefulify` replaces `fs.read` (PR #516 review).
  'stdin, fs.read replaced': () => {
    const read = fs.read;
    fs.read = function (...a) {
      return Reflect.apply(read, this, a);
    };
    heard(fs.createReadStream('', { fd: 0 }));
  },
  // A replacement that serves its own bytes (PR #516 review, round 2).
  'stdin, fs.read replaced, its own bytes': () => {
    let sent = false;
    fs.read = (fd, b, at, size, position, cb) => {
      const n = sent ? 0 : b.write('abc', at);
      sent = true;
      cb(null, n, b);
    };
    heard(fs.createReadStream('', { fd: 0 }));
  },
  // A stream over the program's own `fs` object (round 3), and the read itself.
  'stdin, the program’s fs as options.fs': () => heard(fs.createReadStream('', { fd: 0, fs })),
  'fs.read of fd 0': () =>
    fs.read(0, Buffer.alloc(4), 0, 4, null, (e, n) =>
      say('cb', e ? `${e.code ?? e.name}/${e.syscall ?? e.feature}` : e, n),
    ),
  // The call as Node takes it (round 4): a trailing argument it ignores, a position it refuses.
  'fs.read of fd 0, a trailing argument': () =>
    fs.read(
      0,
      Buffer.alloc(4),
      0,
      4,
      null,
      (e, n) => say('cb', e ? (e.code ?? e.name) : e, n),
      'extra',
    ),
  'fs.read of fd 0, a bad position': () => {
    try {
      fs.read(0, Buffer.alloc(4), 0, 4, 'bad', (e) => say('cb', e?.code ?? e?.name));
      say('returned');
    } catch (e) {
      say('threw', e.code ?? e.name);
    }
  },
  // What rifty's read answers before stdin's input (round 4).
  'fs.read of fd 0, length 0': () =>
    fs.read(0, Buffer.alloc(4), 0, 0, null, (e, n) => say('cb', e ? (e.code ?? e.name) : e, n)),
  'fs.read of fd 0, a position': () =>
    fs.read(0, Buffer.alloc(4), 0, 4, 5, (e) => say('cb', e ? (e.code ?? e.name) : e)),
  'fs.read of fd 0, closed': () => {
    fs.closeSync(0);
    fs.read(0, Buffer.alloc(4), 0, 4, null, (e) => say('cb', e ? (e.code ?? e.name) : e));
  },
  'stdin, piped': () =>
    heard(fs.createReadStream(null, { fd: 0 })).pipe(heard(fs.createWriteStream('o'))),
  stdout: () => heard(fs.createWriteStream(null, { fd: 1 })).end('out\n'),
  'stdout, no autoClose': () =>
    heard(fs.createWriteStream(null, { fd: 1, autoClose: false })).end('out\n'),
  stderr: () => heard(fs.createWriteStream(null, { fd: 2, autoClose: false })).end('err\n'),
  'a write stream over a fd, its number': () => {
    const ws = heard(fs.createWriteStream('n'));
    ws.on('open', (fd) => say(fd === ws.fd, fd > 2, fs.fstatSync(fd).size));
    ws.end('x');
  },
  'two streams over one fd': () => {
    const fd = fs.openSync('two', 'w+');
    const a = heard(fs.createWriteStream(null, { fd, autoClose: false }));
    a.end('abc', () =>
      heard(fs.createReadStream(null, { fd, start: 0 })).on('close', () =>
        say(fs.readFileSync('two', 'utf8')),
      ),
    );
  },
};
if (process.argv[2] === 'list') console.log(JSON.stringify(Object.keys(CASES)));
else CASES[process.argv[2]]();
