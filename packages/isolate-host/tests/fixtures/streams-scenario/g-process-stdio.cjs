// Consumers C13, C14 (unit 8b inventory): `process.stdout`/`stderr`/`stdin` under Node's stream
// functions. Rows report on stdout; the stream a row ends is stderr.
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
const readline = require('node:readline');
const { Readable, Writable, finished, addAbortSignal, compose } = stream;
const attempt = (f) => {
  try {
    return f();
  } catch (e) {
    return `threw ${e2s(e)}`;
  }
};
const chain = (o) =>
  `Stream:${o instanceof stream.Stream} Readable:${o instanceof Readable} Writable:${o instanceof Writable} isReadable:${stream.isReadable(o)} isWritable:${stream.isWritable(o)}`;
const OPEN_MS = 25;
const ABORT_MS = 100;
// finished() on an open stream calls back only once its stream finishes; `emits` feeds it that event.
const openFinished = (name, pick, emits) =>
  row(`finished(${name})`, ['while open', `on '${emits}'`], ['the waits'], (out, end) => {
    const o = pick();
    let calls = 0;
    try {
      finished(o, (...a) => {
        calls++;
        out(`on '${emits}'`, `cb ${args(a)}`);
      });
    } catch (e) {
      out('while open', `threw ${e2s(e)}`);
      return end();
    }
    setTimeout(() => {
      out('while open', `${calls} calls`);
      o.emit(emits);
      setTimeout(() => {
        out(`on '${emits}'`, `${calls} calls`);
        end('the waits');
      }, 20);
    }, OPEN_MS);
  });
for (const name of ['stdout', 'stderr']) {
  row(`process.${name} chain`, ['chain'], ['the checks'], (out, end) => {
    out('chain', chain(process[name]));
    end('the checks');
  });
  openFinished(`process.${name}`, () => process[name], 'finish');
  row(`compose(process.${name})`, ['duplex'], ['the checks'], (out, end) => {
    let d;
    try {
      d = compose(process[name]);
    } catch (e) {
      out('duplex', `threw ${e2s(e)}`);
      return end();
    }
    out('duplex', `same=${d === process[name]} ${chain(d)}`);
    d.on('error', (e) => out('duplex', `error ${e2s(e)}`));
    setTimeout(() => end('the checks'), 20);
  });
}
row('process.stdin chain', ['chain'], ['the checks'], (out, end) => {
  out('chain', chain(process.stdin));
  end('the checks');
});
row('Readable.pipe(process.stdout)', ['source', 'stdout'], ["source 'end'"], (out, end) => {
  const src = Readable.from(['piped\n']);
  src.on('end', () =>
    setImmediate(() => {
      out(
        'source',
        `end data/end listeners ${src.listenerCount('data')}/${src.listenerCount('end')}`,
      );
      out('stdout', `writableEnded=${process.stdout.writableEnded}`);
      end("source 'end'");
    }),
  );
  src.pipe(process.stdout);
});
row('readline over a Readable', ['lines', 'input'], ['rl close'], (out, end) => {
  const input = Readable.from(['a\nb', '\nc\nlast']);
  const rl = readline.createInterface({ input });
  rl.on('line', (l) => out('lines', l)).on('close', () => {
    out('lines', 'close');
    setImmediate(() => {
      out(
        'input',
        `data/end/close listeners ${input.listenerCount('data')}/${input.listenerCount('end')}/${input.listenerCount('close')}`,
      );
      end('rl close');
    });
  });
});
// 10 s: Node's /dev/null stdin (`ignore`) misses a 3 s bound under load (5/300 sequential).
row(
  'finished(process.stdin)',
  ['cb'],
  ['finished cb'],
  (out, end) => {
    finished(process.stdin, (...a) => {
      out('cb', args(a));
      process.stdin.pause();
      end('finished cb');
    });
    process.stdin.resume();
    // A stdin that never ends, or a callback before its end, must not keep the program alive.
    return () => process.stdin.pause();
  },
  10000,
);
row('Readable.from(process.stdin)', ['values'], ['its end or error'], (out, end) => {
  let r;
  try {
    r = Readable.from(process.stdin);
  } catch (e) {
    out('values', `threw ${e2s(e)}`);
    return end();
  }
  r.on('data', (d) => out('values', `data ${kindOf(d)} ${d}`))
    .on('end', () => {
      out('values', 'end');
      end('its end or error');
    })
    .on('error', (e) => {
      out('values', `error ${e2s(e)}`);
      end('its end or error');
    });
});
// rifty's stdin refuses these by name (`process.stdin.*`); Node's is a Readable.
row('process.stdin: read, pipe, readable, iterate', ['calls'], ['the checks'], (out, end) => {
  const sink = new Writable({ write: (_c, _e, cb) => cb() });
  out('calls', `read ${attempt(() => String(process.stdin.read()))}`);
  out('calls', `pipe ${attempt(() => String(process.stdin.pipe(sink) === sink))}`);
  out(
    'calls',
    `on('readable') ${attempt(() => String(process.stdin.on('readable', () => {}) === process.stdin))}`,
  );
  out('calls', `iterator ${attempt(() => typeof process.stdin[Symbol.asyncIterator]().next)}`);
  end('the checks');
});
row('compose(process.stdin)', ['duplex'], ['the checks'], (out, end) => {
  let d;
  try {
    d = compose(process.stdin);
  } catch (e) {
    out('duplex', `threw ${e2s(e)}`);
    return end();
  }
  out('duplex', `same=${d === process.stdin} ${chain(d)}`);
  d.on('error', (e) => out('duplex', `error ${e2s(e)}`));
  setTimeout(() => end('the checks'), 20);
});
// Last: an abort reaches `destroy()`, which the process streams may not have, and a throw out of an abort
// listener ends an in-process run.
for (const name of ['stdin', 'stderr', 'stdout']) {
  row(`addAbortSignal(process.${name}) then abort`, ['events'], ['the wait'], (out, end) => {
    const o = process[name];
    const ac = new AbortController();
    try {
      addAbortSignal(ac.signal, o);
    } catch (e) {
      out('events', `threw ${e2s(e)}`);
      return end();
    }
    const onError = (e) => out('events', `error ${e2s(e)}`);
    const onClose = () => out('events', 'close');
    // An abort listener's throw is an uncaught error: part of what the row records, not only a note.
    const onUncaught = (e) => out('events', `uncaught ${e2s(e)}`);
    o.on('error', onError).on('close', onClose);
    process.on('uncaughtException', onUncaught);
    ac.abort();
    setTimeout(() => {
      process.removeListener('uncaughtException', onUncaught);
      out('events', `destroyed=${o.destroyed} writable=${o.writable}`);
      end('the wait');
    }, ABORT_MS);
  });
}
runRows();
