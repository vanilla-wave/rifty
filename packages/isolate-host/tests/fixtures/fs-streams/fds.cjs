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
