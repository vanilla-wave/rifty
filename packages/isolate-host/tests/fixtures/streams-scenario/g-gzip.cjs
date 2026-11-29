// Consumer C7 (unit 8b contract): rifty's `zlib.Gzip` (a `Transform` with its own `destroy()`)
// under Node's stream functions.
// --- rows: the same text in every g-* program (fixtures README; consumer-guards.test.ts checks) ---
// row(name, subs, run, ms, unref): `run(out, end)` records `out(sub, value)`; at `end()`, or at its
// deadline — one timer of `ms` (3 s by default), printing `<name>: TIMEOUT => <ms> ms, nothing for
// <subs with no value>`, then the cleanup `run` returned (kill a child, close a socket) — the row prints
// one `<name>: <sub> => <values>` line per declared sub, in declared order, values of one sub in event
// order. What a row records after its line (`late: <name>: <sub> => <value>`), a process warning
// (`warning: <name>:<code> => seen`) and an uncaught error (`uncaught: <code> => seen`; recorded, not
// fatal, so later rows run) print sorted 500 ms after the last row, then `tail => done`; one recorded
// later prints at once as `after tail: …`. `unref`: the deadline does not hold the loop.
const ROWS = [];
const NOTES = [];
let tailed = false;
const e2s = (e) => (e ? (e.code ? String(e.code) : `${e.name}:${e.message}`) : 'none');
const note = (key, value) => {
  if (tailed) console.log(`after tail: ${key} => ${value}`);
  else NOTES.push(`${key} => ${value}`);
};
process.on('warning', (w) => note(`warning: ${w.name}${w.code ? `:${w.code}` : ''}`, 'seen'));
process.on('uncaughtException', (e) => note(`uncaught: ${e2s(e)}`, 'seen'));
process.on('exit', () => {
  if (!tailed) console.log('exit before tail');
});
const row = (name, subs, run, ms = 3000, unref = false) =>
  ROWS.push({ name, subs, run, ms, unref });
const args = (a) =>
  `args=${a.length} ${a.map((v) => (v instanceof Error ? e2s(v) : String(v))).join(' ')}`.trim();
function runRows() {
  const next = () => {
    const r = ROWS.shift();
    if (r === undefined) {
      setTimeout(() => {
        for (const line of NOTES.sort()) console.log(line);
        tailed = true;
        console.log('tail => done');
      }, 500);
      return;
    }
    const seen = new Map(r.subs.map((s) => [s, []]));
    let open = true;
    const out = (sub, v) => {
      if (!seen.has(sub)) throw new Error(`${r.name}: undeclared sub ${sub}`);
      if (open) seen.get(sub).push(String(v));
      else note(`late: ${r.name}: ${sub}`, v);
    };
    let cleanup;
    const end = (why) => {
      if (!open) return;
      open = false;
      clearTimeout(timer);
      for (const [sub, vs] of seen)
        console.log(`${r.name}: ${sub} => ${vs.join(', ') || '(none)'}`);
      if (why === 'TIMEOUT') {
        const none = [...seen].filter(([, vs]) => vs.length === 0).map(([sub]) => sub);
        console.log(
          `${r.name}: TIMEOUT => ${r.ms} ms, nothing for ${none.join(', ') || '(every sub had a value)'}`,
        );
        if (typeof cleanup === 'function') cleanup();
      }
      setTimeout(next, 20);
    };
    const timer = setTimeout(() => end('TIMEOUT'), r.ms);
    if (r.unref) timer.unref();
    try {
      cleanup = r.run(out, () => end());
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
row('pipeline(src, createGzip(), sink)', ['cb', 'round trip', 'gz'], (out, end) => {
  const got = [];
  const gz = zlib.createGzip();
  const keep = setInterval(() => {}, 50); // the loop held (after the Gzip: its throw leaks no timer)
  gz.on('end', () => out('gz', 'end'))
    .on('finish', () => out('gz', 'finish'))
    .on('close', () => out('gz', 'close'));
  pipeline(Readable.from([Buffer.from('hello '), Buffer.from('world')]), gz, sink(got), (...a) => {
    out('cb', args(a));
    const gz = Buffer.concat(got);
    out(
      'cb',
      `compressed sha256 ${crypto.createHash('sha256').update(gz).digest('hex').slice(0, 16)}`,
    );
    zlib.gunzip(gz, (e, r) => {
      out('round trip', e ? e2s(e) : String(r));
      clearInterval(keep);
      end();
    });
  });
  return () => clearInterval(keep);
});
row('write() with no reader (backpressure)', ['writes'], (out, end) => {
  const gz = zlib.createGzip({ highWaterMark: 1024 });
  const chunk = Buffer.alloc(4096, 1);
  const rets = [];
  for (let i = 0; i < 6; i++) rets.push(gz.write(chunk));
  out('writes', `${rets.join(',')} writableNeedDrain=${gz.writableNeedDrain}`);
  gz.destroy();
  gz.on('close', end);
});
row('createGzip() shape', ['chain'], (out, end) => {
  const gz = zlib.createGzip();
  out('chain', `Transform:${gz instanceof Transform} Gzip:${gz instanceof zlib.Gzip}`);
  gz.destroy();
  gz.on('close', end);
});
row('gz.destroy(err) after a write', ['gz'], (out, end) => {
  const gz = zlib.createGzip();
  gz.on('error', (e) => out('gz', `error ${e2s(e)}`)).on('close', () => {
    out('gz', `close destroyed=${gz.destroyed}`);
    end();
  });
  gz.write('abc');
  setImmediate(() => {
    gz.destroy(new Error('gboom'));
    out('gz', `destroyed=${gz.destroyed}`);
  });
});
row('pipeline(failing src, createGzip(), sink)', ['cb', 'gz'], (out, end) => {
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
    setTimeout(end, 20);
  });
});
row('finished(gz) after end()', ['cb'], (out, end) => {
  const gz = zlib.createGzip();
  const keep = setInterval(() => {}, 50);
  gz.resume();
  finished(gz, (...a) => {
    out('cb', args(a));
    clearInterval(keep);
    end();
  });
  gz.end('x');
  return () => clearInterval(keep);
});
// Nothing else holds the loop in the last row (its deadline is unref'd): Node's zlib work does.
row(
  'pipeline(src, createGzip(), sink) alone in the loop',
  ['cb', 'round trip'],
  (out, end) => {
    const got = [];
    pipeline(
      Readable.from([Buffer.from('hello '), Buffer.from('world')]),
      zlib.createGzip(),
      sink(got),
      (...a) => {
        out('cb', args(a));
        zlib.gunzip(Buffer.concat(got), (e, r) => {
          out('round trip', e ? e2s(e) : String(r));
          end();
        });
      },
    );
  },
  5000,
  true,
);
runRows();
