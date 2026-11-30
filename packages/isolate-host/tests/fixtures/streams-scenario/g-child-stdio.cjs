// Consumers C1–C4, C16 (unit 8b inventory): a child's stdio under Node's stream functions — the
// same-realm route in-process, the kernel Worker child on Workbench, the no-COI child on the SDK.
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
const { spawn, exec, execSync } = require('node:child_process');
const readline = require('node:readline');
const { Readable, Writable, pipeline, finished } = require('node:stream');
// Children: no `setEncoding`/`pipe` on their stdin, only events; `exitCode`, not `process.exit()` in a
// stdin listener (the same-realm route runs it inside the parent's `end()`:
// runtime-js/same-realm-child-async-throw-ownership).
fs.writeFileSync(
  'echo.cjs',
  `let s = '';
process.stdin.on('data', (d) => { s += d; });
process.stdin.on('end', () => { process.stdout.write(s.toUpperCase()); process.stderr.write('e:' + s.length); });
`,
);
fs.writeFileSync(
  'hold.cjs',
  `process.stdout.write('a');
process.stdin.on('data', () => {});
process.stdin.on('end', () => { process.exitCode = 3; });
`,
);
fs.writeFileSync(
  'fail.cjs',
  "process.stdout.write('partial');\nprocess.stderr.write('bad thing');\nprocess.exitCode = 2;\n",
);
fs.writeFileSync('say.cjs', "process.stdout.write('inherited line\\n');\n");
fs.writeFileSync('slow-say.cjs', "setTimeout(() => process.stdout.write('late line'), 300);\n");
fs.writeFileSync(
  'lines.cjs',
  "process.stdout.write('one\\ntwo\\nthr');\nprocess.stdout.write('ee\\n');\n",
);
const sink = (into) =>
  new Writable({
    write(c, _e, cb) {
      into.push(c);
      cb();
    },
  });
const text = (chunks) => JSON.stringify(chunks.map(String).join(''));
const kinds = (chunks) => `chunks ${[...new Set(chunks.map(kindOf))].join('|')}`;
const codes = (out, child, sub, end, endName = 'child close') => {
  child.on('exit', (c, s) => out(sub, `exit ${c} ${s}`));
  child.on('close', (c, s) => {
    out(sub, `close ${c} ${s}`);
    end(endName);
  });
};

row(
  'spawn echo: pipeline in and out',
  ['stdin', 'stdout', 'stderr', 'child', 'after close'],
  ['write cb'],
  (out, end) => {
    const child = spawn('node', ['echo.cjs']);
    const got = [];
    pipeline(Readable.from(['x\n', 'y\n']), child.stdin, (...a) =>
      out('stdin', `pipeline cb ${args(a)}`),
    );
    pipeline(child.stdout, sink(got), (...a) =>
      out('stdout', `pipeline cb ${args(a)} body=${text(got)} ${kinds(got)}`),
    );
    child.stdout.on('end', () => out('stdout', 'end')).on('close', () => out('stdout', 'close'));
    finished(child.stderr, (...a) => out('stderr', `finished ${args(a)}`));
    child.stderr
      .on('data', (d) => out('stderr', `data ${kindOf(d)} ${d}`))
      .on('end', () => out('stderr', 'end'))
      .on('close', () => out('stderr', 'close'));
    codes(out, child, 'child', () => {
      out('after close', `stdin.destroyed=${child.stdin.destroyed}`);
      child.stdin.write('z', (e) => {
        out('after close', `write cb ${e2s(e)}`);
        end('write cb');
      });
    });
    return () => child.kill();
  },
  10000,
);
row(
  'child.stdout.setEncoding(utf8)',
  ['stdout', 'child'],
  ['child close'],
  (out, end) => {
    const child = spawn('node', ['lines.cjs']);
    const got = [];
    child.stdout.setEncoding('utf8').on('data', (d) => got.push(d));
    child.stdout.on('end', () => out('stdout', `end body=${text(got)} ${kinds(got)}`));
    codes(out, child, 'child', end);
    return () => child.kill();
  },
  10000,
);
row(
  'child.stdout.destroy(err) mid-run',
  ['stdout', 'child'],
  ['child close'],
  (out, end) => {
    const child = spawn('node', ['hold.cjs']);
    child.stdout.once('data', (d) => {
      out('stdout', `data ${kindOf(d)} ${d}`);
      setImmediate(() => {
        child.stdout.destroy(new Error('boom'));
        out('stdout', `destroyed=${child.stdout.destroyed}`);
        child.stdin.end();
      });
    });
    child.stdout
      .on('error', (e) => out('stdout', `error ${e2s(e)}`))
      .on('end', () => out('stdout', 'end'))
      .on('close', () => out('stdout', 'close'));
    codes(out, child, 'child', end);
    return () => child.kill();
  },
  10000,
);
row(
  'child.stdin.destroy() before a write',
  ['stdin', 'child'],
  ['child close'],
  (out, end) => {
    const child = spawn('node', ['hold.cjs']);
    child.stdin
      .on('error', (e) => out('stdin', `error ${e2s(e)}`))
      .on('finish', () => out('stdin', 'finish'))
      .on('close', () => out('stdin', 'close'));
    child.stdout.on('data', () => {});
    child.stdin.destroy();
    out('stdin', `destroyed=${child.stdin.destroyed}`);
    codes(out, child, 'child', end);
    return () => child.kill();
  },
  10000,
);
row(
  'spawn in a missing cwd: ended stdout',
  ['stdout', 'child'],
  ['stdout close', 'child close'],
  (out, end) => {
    const child = spawn('node', ['echo.cjs'], { cwd: 'no-such-dir' });
    child.on('error', (e) => out('child', `error ${e.code}`));
    child.stdout
      .on('end', () => out('stdout', 'end'))
      .on('close', () => {
        out('stdout', 'close');
        end('stdout close');
      });
    child.stdout.resume();
    finished(child.stdout, (...a) => out('stdout', `finished ${args(a)}`));
    child.on('close', (c, s) => {
      out('child', `close ${c} ${s}`);
      end('child close');
    });
  },
  10000,
);
// The same-realm route serves every command but `node` on the browser hosts too (C1): `kill` is its
// normal path there (`kill -USR2 <pid>`), a missing command its error path.
row(
  'spawn kill -USR2 <own pid>',
  ['stdout', 'child', 'signal'],
  ['stdout close', 'child close', 'SIGUSR2'],
  (out, end) => {
    const onSignal = () => {
      out('signal', 'SIGUSR2');
      end('SIGUSR2');
    };
    process.once('SIGUSR2', onSignal);
    const child = spawn('kill', ['-USR2', String(process.pid)]);
    child.on('error', (e) => out('child', `error ${e2s(e)}`));
    child.stdout
      .on('end', () => out('stdout', 'end'))
      .on('close', () => {
        out('stdout', 'close');
        end('stdout close');
      });
    child.stdout.resume();
    child.on('close', (c, s) => {
      out('child', `close ${c} ${s}`);
      end('child close');
    });
    return () => process.removeListener('SIGUSR2', onSignal);
  },
  10000,
);
row(
  'spawn a missing command',
  ['stdout', 'child'],
  ['stdout close', 'child close'],
  (out, end) => {
    const child = spawn('no-such-command-8b');
    child.on('error', (e) => out('child', `error ${e.code} ${e.syscall}`));
    child.stdout
      .on('end', () => out('stdout', 'end'))
      .on('close', () => {
        out('stdout', 'close');
        end('stdout close');
      });
    child.stdout.resume();
    child.on('close', (c, s) => {
      out('child', `close ${c} ${s}`);
      end('child close');
    });
  },
  10000,
);
row(
  'exec: buffered output',
  ['ok', 'failing'],
  ['second exec callback'],
  (out, end) => {
    exec('node echo.cjs', (e, stdout, stderr) => {
      out(
        'ok',
        `${e2s(e)} stdout=${kindOf(stdout)} ${JSON.stringify(stdout)} stderr=${JSON.stringify(stderr)}`,
      );
      exec('node fail.cjs', (e2, stdout2, stderr2) => {
        out(
          'failing',
          `code=${e2?.code} killed=${e2?.killed} stdout=${JSON.stringify(stdout2)} stderr=${JSON.stringify(stderr2)}`,
        );
        end('second exec callback');
      });
    }).stdin.end('in\n');
  },
  // Two children in turn: one SDK run under load missed 10 s (1 of 23).
  30000,
);
row(
  'exec: maxBuffer',
  ['cb'],
  ['exec callback'],
  (out, end) => {
    exec('node say.cjs', { maxBuffer: 4 }, (e, stdout) => {
      out('cb', `${e2s(e)} stdout=${JSON.stringify(stdout)}`);
      end('exec callback');
    });
  },
  30000,
);
row(
  "spawn with stdio 'inherit'",
  ['child'],
  ['child close'],
  (out, end) => {
    const child = spawn('node', ['say.cjs'], { stdio: 'inherit' });
    out('child', `stdout=${child.stdout}`);
    child.on('close', (c, s) => {
      out('child', `close ${c} ${s}`);
      end('child close');
    });
  },
  10000,
);
row(
  'spawn with process.stdout in a stdio slot',
  ['child'],
  ['child close'],
  (out, end) => {
    let child;
    try {
      child = spawn('node', ['say.cjs'], { stdio: ['ignore', process.stdout, 'ignore'] });
    } catch (e) {
      out('child', `threw ${e2s(e)}`);
      return end();
    }
    out('child', `stdout=${child.stdout}`);
    child.on('error', (e) => out('child', `error ${e2s(e)}`));
    child.on('close', (c, s) => {
      out('child', `close ${c} ${s}`);
      end('child close');
    });
  },
  10000,
);
row('execSync', ['ok', 'failing'], ['both calls returned'], (out, end) => {
  try {
    out('ok', JSON.stringify(String(execSync('node say.cjs'))));
  } catch (e) {
    out('ok', `threw ${e2s(e)}`);
  }
  try {
    execSync('node fail.cjs', { stdio: 'pipe' });
    out('failing', 'no throw');
  } catch (e) {
    out(
      'failing',
      `status=${e.status} stderr=${JSON.stringify(String(e.stderr))} stdout=${JSON.stringify(String(e.stdout))}`,
    );
  }
  end('both calls returned');
});
row(
  'readline over child.stdout',
  ['lines', 'child'],
  ['child close'],
  (out, end) => {
    const child = spawn('node', ['lines.cjs']);
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (l) => out('lines', l)).on('close', () => out('lines', 'rl close'));
    codes(out, child, 'child', end);
    return () => child.kill();
  },
  10000,
);
// The loop is held by the child's open output alone (C19): the child is unref'd, and so is this deadline.
row(
  'child.unref() with stdout open',
  ['stdout'],
  ['stdout end'],
  (out, end) => {
    const child = spawn('node', ['slow-say.cjs']);
    child.unref();
    child.stdout
      .on('data', (d) => out('stdout', `data ${d}`))
      .on('end', () => {
        out('stdout', 'end');
        end('stdout end');
      });
    return () => child.kill();
  },
  10000,
  true,
);
runRows();
