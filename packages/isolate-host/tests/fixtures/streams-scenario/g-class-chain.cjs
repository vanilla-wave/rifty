// Consumer C15 (unit 8b inventory): the Node classes rifty exposes over the stream core — their
// prototype chain against `stream.*` and what constructing one does.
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
const stream = require('node:stream');
const tryRequire = (n) => {
  try {
    return require(n);
  } catch (e) {
    return e;
  }
};
const CLASSES = [
  ['zlib', 'Gzip', 'Transform'],
  ['zlib', 'Gunzip', 'Transform'],
  ['zlib', 'Deflate', 'Transform'],
  ['zlib', 'Inflate', 'Transform'],
  ['net', 'Socket', 'Duplex'],
  ['crypto', 'Hash', 'Transform'],
  ['crypto', 'Hmac', 'Transform'],
  ['http', 'IncomingMessage', 'Readable'],
  ['http', 'OutgoingMessage', 'Stream'],
  ['http', 'ServerResponse', 'Stream'],
  ['http', 'ClientRequest', 'Stream'],
];
for (const [mod, name, base] of CLASSES) {
  row(`${mod}.${name}`, ['chain', 'construct'], ['the checks'], (out, end) => {
    const m = tryRequire(mod);
    if (m instanceof Error) {
      out('chain', `require threw ${e2s(m)}`);
      return end();
    }
    const C = m[name];
    if (typeof C !== 'function') {
      out('chain', typeof C);
      return end();
    }
    out(
      'chain',
      `prototype instanceof stream.${base}:${C.prototype instanceof stream[base]} Stream:${C.prototype instanceof stream.Stream}`,
    );
    try {
      const o =
        mod === 'crypto'
          ? name === 'Hash'
            ? m.createHash('sha256')
            : m.createHmac('sha256', 'k')
          : mod === 'http' && name === 'ServerResponse'
            ? new C({ method: 'GET', httpVersionMajor: 1, httpVersionMinor: 1 })
            : mod === 'http' && name === 'IncomingMessage'
              ? new C(null)
              : mod === 'http' && name === 'ClientRequest'
                ? new C({ port: 1, host: '127.0.0.1' })
                : new C();
      if (typeof o.on === 'function') o.on('error', () => {});
      out('construct', `ok instanceof stream.${base}:${o instanceof stream[base]}`);
      if (typeof o.destroy === 'function') o.destroy();
    } catch (e) {
      out('construct', `threw ${e2s(e)}`);
    }
    end('the checks');
  });
}
row('pipeline(Readable.from, createHash(sha256))', ['cb'], ['pipeline cb'], (out, end) => {
  const crypto = require('node:crypto');
  const h = crypto.createHash('sha256');
  try {
    stream.pipeline(stream.Readable.from(['abc']), h, (...a) => {
      out('cb', `${args(a)} digest=${a[0] ? '' : h.digest('hex').slice(0, 16)}`);
      end('pipeline cb');
    });
  } catch (e) {
    out('cb', `threw ${e2s(e)}`);
    end();
  }
});
runRows();
