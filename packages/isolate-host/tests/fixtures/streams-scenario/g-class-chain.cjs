// Consumer C15 (unit 8b contract): the Node classes rifty exposes over the stream core — their
// prototype chain against `stream.*` and what constructing one does.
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
  row(`${mod}.${name}`, ['chain', 'construct'], (out, end) => {
    const m = tryRequire(mod);
    if (m instanceof Error) {
      out('chain', `require threw ${m.code || m.name}`);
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
                ? null
                : new C();
      out(
        'construct',
        o === null
          ? 'not constructed'
          : `ok instanceof stream.${base}:${o instanceof stream[base]}`,
      );
      if (o && typeof o.destroy === 'function') o.destroy();
    } catch (e) {
      out('construct', `threw ${e.code || e.name}`);
    }
    end();
  });
}
row('pipeline(Readable.from, createHash(sha256))', ['cb'], (out, end) => {
  const crypto = require('node:crypto');
  const h = crypto.createHash('sha256');
  try {
    stream.pipeline(stream.Readable.from(['abc']), h, (...a) => {
      out('cb', `${args(a)} digest=${a[0] ? '' : h.digest('hex').slice(0, 16)}`);
      end();
    });
  } catch (e) {
    out('cb', `threw ${e.code || e.name}`);
    end();
  }
});
runRows();
