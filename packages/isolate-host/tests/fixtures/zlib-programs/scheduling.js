// One row a run (argv[2]); none or empty: the row names. Each prints the order its callbacks ran in; each
// is Node's only order, 100/100 and under load (Node races a write's callback beside immediates and
// `promisify(gzip)` beside `fs.readFile`: not rows).
const zlib = require('node:zlib');
const fs = require('node:fs');

const log = [];
const print = () => console.log(log.join(' '));
const rows = {
  // Inside an I/O callback: a one-shot's rounds against immediates queued beside it.
  'deflate beside immediates': () =>
    fs.readFile('package.json', () => {
      zlib.deflate('x', () => {
        log.push('deflate');
        print();
      });
      setImmediate(() => log.push('imm1'));
      setImmediate(() => setImmediate(() => log.push('imm2')));
    }),
  // Pinned: no thread pool, a long job's first round (its whole output: compressible) queued first
  // completes first (Node: the short one).
  'concurrent one-shots': () => {
    const done = (name) => {
      log.push(name);
      if (log.length === 2) print();
    };
    zlib.gzip(Buffer.alloc(4 << 20, 'a'), () => done('long'));
    zlib.gzip('x', () => done('short'));
  },
};
const row = process.argv[2];
if (!row) console.log(Object.keys(rows).join('\n'));
else rows[row]();
