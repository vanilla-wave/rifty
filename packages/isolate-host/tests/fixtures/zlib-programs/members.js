// flush, params, reset and close on a deflate stream in every state: fresh, mid-write, after a flush,
// after end(), ended, closed, errored (an inflate fed garbage). Trace: callbacks, events, errors,
// output, final state. argv[2]: `<state>|<op>`, one row a process (Node itself throws an uncaught
// ERR_INTERNAL_ASSERTION in some); none: prints the rows.
const zlib = require('node:zlib');
const { sha, err, text } = require('./lib.js');

const T = text(30_000);
// A state is read after wall-clock waits: each far past the work in Node and in the guest under CI load
// (300 KB with 20 ms ticks raced there: a later end() makes Node's own params() Z_STREAM_ERROR).
const tick = () => new Promise((r) => setTimeout(r, 100));
const STATES = {
  fresh: async () => zlib.createDeflate(),
  'mid-write': async () => {
    const s = zlib.createDeflate();
    s.write(T);
    return s;
  },
  'after flush': async () => {
    const s = zlib.createDeflate();
    s.write(T.subarray(0, 1000));
    await new Promise((r) => s.flush(r));
    return s;
  },
  'after end()': async () => zlib.createDeflate().end(T.subarray(0, 5000)),
  ended: async () => {
    const s = zlib.createDeflate();
    s.resume();
    s.end('abc');
    await new Promise((r) => s.on('end', r));
    return s;
  },
  closed: async () => {
    const s = zlib.createDeflate();
    s.close();
    await tick();
    return s;
  },
  errored: async () => {
    const s = zlib.createInflate();
    s.on('error', () => {});
    s.end(Buffer.from('garbage garbage'));
    await tick();
    return s;
  },
};
const OPS = {
  'flush()': (s, t) => s.flush(() => t.push('flush cb')),
  'flush(Z_FULL_FLUSH)': (s, t) => s.flush(zlib.constants.Z_FULL_FLUSH, () => t.push('flush cb')),
  'params(1, 0)': (s, t) => s.params(1, 0, (e) => t.push(`params cb ${e ? err(e) : ''}`)),
  'reset()': (s) => s.reset(),
  'close(cb)': (s, t) => s.close((e) => t.push(`close cb ${e ? err(e) : ''}`)),
};
const row = process.argv[2];
if (!row) {
  for (const state of Object.keys(STATES))
    for (const op of Object.keys(OPS)) console.log(`${state}|${op}`);
} else
  (async () => {
    const [state, op] = row.split('|');
    const s = await STATES[state]();
    const t = [];
    const out = [];
    s.on('data', (c) => out.push(c));
    for (const ev of ['error', 'end', 'finish', 'close'])
      s.on(ev, (e) => t.push(ev === 'error' ? `error ${err(e)}` : ev));
    try {
      OPS[op](s, t);
      t.push('returned');
    } catch (e) {
      t.push(`threw ${err(e)}`);
    }
    await tick();
    if (!s.writableEnded && !s.destroyed) s.end();
    await tick();
    await tick();
    const st = [
      s.destroyed,
      s.closed,
      s._closed,
      s._handle === null,
      s.writableEnded,
      s.readableEnded,
      s.bytesWritten,
    ];
    console.log(state, '|', op, '|', t.join(', '), '|', sha(Buffer.concat(out)), '|', st.join(' '));
  })();
