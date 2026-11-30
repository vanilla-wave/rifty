// Consumer C7 (unit 8b inventory): rifty's `zlib.Gzip` (a `Transform` with its own `destroy()`)
// under Node's stream functions.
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
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Readable, Writable, Transform, pipeline, finished } = require('node:stream');
const sink = (into) =>
  new Writable({
    write(c, _e, cb) {
      into.push(c);
      cb();
    },
  });
row('pipeline(src, createGzip(), sink)', ['cb', 'round trip', 'gz'], ['gunzip cb'], (out, end) => {
  const got = [];
  const gz = zlib.createGzip();
  const keep = setInterval(() => {}, 50); // the loop held (after the Gzip: its throw leaks no timer)
  gz.on('end', () => out('gz', 'end'))
    .on('finish', () => out('gz', 'finish'))
    .on('close', () => out('gz', 'close'));
  pipeline(Readable.from([Buffer.from('hello '), Buffer.from('world')]), gz, sink(got), (...a) => {
    out('cb', `${args(a)} chunks ${[...new Set(got.map(kindOf))].join('|')}`);
    const gz = Buffer.concat(got);
    out(
      'cb',
      `compressed sha256 ${crypto.createHash('sha256').update(gz).digest('hex').slice(0, 16)}`,
    );
    zlib.gunzip(gz, (e, r) => {
      out('round trip', e ? e2s(e) : String(r));
      clearInterval(keep);
      end('gunzip cb');
    });
  });
  return () => clearInterval(keep);
});
row('write() with no reader (backpressure)', ['writes'], ['close'], (out, end) => {
  const gz = zlib.createGzip({ highWaterMark: 1024 });
  const chunk = Buffer.alloc(4096, 1);
  const rets = [];
  for (let i = 0; i < 6; i++) rets.push(gz.write(chunk));
  out('writes', `${rets.join(',')} writableNeedDrain=${gz.writableNeedDrain}`);
  gz.destroy();
  gz.on('close', () => end('close'));
});
row('createGzip() shape', ['chain'], ['close'], (out, end) => {
  const gz = zlib.createGzip();
  out('chain', `Transform:${gz instanceof Transform} Gzip:${gz instanceof zlib.Gzip}`);
  gz.destroy();
  gz.on('close', () => end('close'));
});
row('gz.destroy(err) after a write', ['gz'], ['close'], (out, end) => {
  const gz = zlib.createGzip();
  gz.on('error', (e) => out('gz', `error ${e2s(e)}`)).on('close', () => {
    out('gz', `close destroyed=${gz.destroyed}`);
    end('close');
  });
  gz.write('abc');
  setImmediate(() => {
    gz.destroy(new Error('gboom'));
    out('gz', `destroyed=${gz.destroyed}`);
  });
});
row('pipeline(failing src, createGzip(), sink)', ['cb', 'gz'], ['pipeline cb'], (out, end) => {
  const gz = zlib.createGzip();
  gz.on('error', (e) => out('gz', `error ${e2s(e)}`)).on('close', () =>
    out('gz', `close destroyed=${gz.destroyed}`),
  );
  const src = new Readable({
    read() {
      this.destroy(new Error('srcboom'));
    },
  });
  pipeline(src, gz, sink([]), (...a) => {
    out('cb', args(a));
    setTimeout(() => end('pipeline cb'), 20);
  });
});
row('finished(gz) after end()', ['cb'], ['finished cb'], (out, end) => {
  const gz = zlib.createGzip();
  const keep = setInterval(() => {}, 50);
  gz.resume();
  finished(gz, (...a) => {
    out('cb', args(a));
    clearInterval(keep);
    end('finished cb');
  });
  gz.end('x');
  return () => clearInterval(keep);
});
runRows();
