// Consumers C13 and the fs write stream (unit 8c-i): `Duplex.from({ readable, writable })` over an object
// that is a stream in Node and rifty's own here — its write lands and its callback comes; `finished` over the
// ended write stream calls back after the bytes, and with its open failure.
// --- rows: the same text in every g-* program (fixtures README; consumer-guards.test.ts checks) ---
// row(name, subs, ends, run, ms, unref): `run(out, end)` records `out(sub, value)` and reports each
// terminal event named in `ends` by `end(which)` (`end()`: all of them). When every one arrived, or at the
// deadline — one timer of `ms` (3 s by default), printing `<name>: TIMEOUT => <ms> ms, no <ends that did
// not arrive>` — the row runs the cleanup `run` returned (kill a child, close a socket; on a timeout
// only) and prints one `<name>: <sub> => <values>` line per declared sub, in declared order, values of one
// sub in event order. What a row records after its line (`late: <name>: <sub> => <value>`), a process
// warning (`warning: <name>:<code> => seen`) and an uncaught error (`uncaught: <error> => seen`; recorded,
// not fatal, so later rows run) print 250 ms after the last row, then `tail => done`; or, when the process
// exits first, then `exit before tail`. They are sorted by what they are about, each source keeps its
// own order; one recorded after the tail prints at once as `after tail: …`. `unref`: the deadline does not
// hold the loop.
const ROWS = [];
const NOTES = [];
let tailed = false;
const e2s = (e) =>
  e
    ? e.code
      ? String(e.code)
      : e.feature
        ? `${e.name} ${e.feature}`
        : `${e.name}:${e.message}`
    : 'none';
const kindOf = (c) =>
  typeof c === 'string'
    ? 'string'
    : Buffer.isBuffer(c)
      ? 'Buffer'
      : (c?.constructor?.name ?? typeof c);
const note = (key, value) => {
  if (tailed) console.log(`after tail: ${key} => ${value}`);
  else NOTES.push({ key, value });
};
const printNotes = () => {
  // Stable: what one source recorded keeps its order.
  NOTES.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const { key, value } of NOTES.splice(0)) console.log(`${key} => ${value}`);
};
process.on('warning', (w) => note(`warning: ${w.name}${w.code ? `:${w.code}` : ''}`, 'seen'));
process.on('uncaughtException', (e) => note(`uncaught: ${e2s(e)}`, 'seen'));
process.on('exit', () => {
  if (tailed) return;
  printNotes();
  console.log('exit before tail');
});
const row = (name, subs, ends, run, ms = 3000, unref = false) =>
  ROWS.push({ name, subs, ends, run, ms, unref });
const args = (a) =>
  `args=${a.length} ${a.map((v) => (v instanceof Error ? e2s(v) : String(v))).join(' ')}`.trim();
function runRows() {
  const next = () => {
    const r = ROWS.shift();
    if (r === undefined) {
      setTimeout(() => {
        printNotes();
        tailed = true;
        console.log('tail => done');
      }, 250);
      return;
    }
    const seen = new Map(r.subs.map((s) => [s, []]));
    const left = new Set(r.ends);
    let open = true;
    const out = (sub, v) => {
      if (!seen.has(sub)) throw new Error(`${r.name}: undeclared sub ${sub}`);
      if (open) seen.get(sub).push(String(v));
      else note(`late: ${r.name}: ${sub}`, v);
    };
    let cleanup;
    const close = (timedOut) => {
      open = false;
      clearTimeout(timer);
      for (const [sub, vs] of seen)
        console.log(`${r.name}: ${sub} => ${vs.join(', ') || '(none)'}`);
      if (timedOut) {
        console.log(`${r.name}: TIMEOUT => ${r.ms} ms, no ${[...left].join(', ')}`);
        if (typeof cleanup === 'function') cleanup();
      }
      setTimeout(next, 20);
    };
    const end = (which) => {
      if (!open) return;
      if (which === undefined) left.clear();
      else if (r.ends.includes(which)) left.delete(which);
      else throw new Error(`${r.name}: undeclared end ${which}`);
      if (left.size === 0) close(false);
    };
    const timer = setTimeout(() => open && close(true), r.ms);
    if (r.unref) timer.unref();
    try {
      cleanup = r.run(out, end);
    } catch (e) {
      console.log(`${r.name}: threw => ${e2s(e)}`);
      end();
    }
  };
  next();
}
// --- end rows ---
const fs = require('node:fs');
const { Duplex, Readable, finished } = require('node:stream');
for (const name of ['stdout', 'stderr'])
  row(
    `Duplex.from({ writable: process.${name} })`,
    ['duplex', 'write'],
    ['write cb'],
    (out, end) => {
      const d = Duplex.from({ readable: Readable.from([]), writable: process[name] });
      out('duplex', `writable=${d.writable}`);
      d.on('error', (e) => out('write', `error ${e2s(e)}`));
      d.write(`${name} through a Duplex\n`, (...a) => {
        out('write', `cb ${args(a)}`);
        end('write cb');
      });
    },
  );
row(
  'Duplex.from({ writable: fs.WriteStream })',
  ['duplex', 'end', 'file'],
  ['end cb and the file'],
  (out, end) => {
    const ws = fs.createWriteStream('pair.txt');
    const d = Duplex.from({ readable: Readable.from([]), writable: ws });
    out('duplex', `writable=${d.writable}`);
    d.on('error', (e) => out('end', `error ${e2s(e)}`));
    const file = () => {
      out('file', JSON.stringify(fs.readFileSync('pair.txt', 'utf8')));
      end('end cb and the file');
    };
    d.end('pair', (...a) => {
      out('end', `cb ${args(a)}`);
      // The write stream's own close or, refused, what is there by then.
      setTimeout(file, 100);
    });
  },
);
row('finished(fs.WriteStream) after end()', ['finished', 'file'], ['finished cb'], (out, end) => {
  const ws = fs.createWriteStream('ended.txt');
  ws.write('hello');
  ws.end();
  finished(ws, (e) => {
    out('finished', `cb ${e2s(e)}`);
    out('file', fs.existsSync('ended.txt') ? fs.readFileSync('ended.txt', 'utf8') : 'absent');
    end('finished cb');
  });
});
row(
  'finished(fs.WriteStream) after end(), no such directory',
  ['finished'],
  ['finished cb'],
  (out, end) => {
    const ws = fs.createWriteStream('no-such-directory/o.txt');
    ws.end('x');
    finished(ws, (e) => {
      out('finished', `cb ${e2s(e)}`);
      end('finished cb');
    });
  },
);
runRows();
