// `node batches.cjs <turns>`: a write stream's batches (`_writev`) and its `flush`: bytes, positions,
// callback order and arguments, failures. `<row> => <value>`.
const fs = require('node:fs');
const turns = Number(process.argv[2] ?? 0);
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done());
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
const e2s = (e) => (e ? `${e.code ?? e.name}${e.syscall ? `/${e.syscall}` : ''}` : String(e));
const EVENTS = ['open', 'ready', 'drain', 'finish', 'error', 'close'];
/** `steps(ws, cb)` over a stream; its events and callbacks in order, `bytesWritten`, `pos`, the file. */
const trial = async (options, steps, { seed, before } = {}) => {
  const file = `f${trial.n++}`;
  if (seed !== undefined) fs.writeFileSync(file, seed);
  const log = [];
  const ws = fs.createWriteStream(file, typeof options === 'function' ? options(file) : options);
  for (const n of EVENTS) ws.on(n, (a) => log.push(n === 'error' ? `error ${e2s(a)}` : n));
  const cb =
    (name) =>
    (...a) =>
      log.push(`${name}(${a.map(e2s)}) ${ws.bytesWritten}`);
  if (before) await before(ws);
  await steps(ws, cb);
  await drained();
  return `${log.join(' ')} bytes=${ws.bytesWritten} pos=${ws.pos} ${JSON.stringify(fs.readFileSync(file, 'latin1'))}`;
};
trial.n = 0;
const batch = (ws, cb) => {
  ws.cork();
  ws.write('one', cb('1'));
  ws.write('twó', cb('2'));
  ws.write(Buffer.from('3'), cb('3'));
  ws.write(new Uint8Array([52, 53]), cb('4'));
  ws.write('NQ==', 'base64', cb('5'));
  ws.uncork();
};
const pending = (ws, cb) => {
  for (let i = 0; i < 4; i++) ws.write(`p${i}`, cb(`${i}`));
};
const opened = (ws) => new Promise((done) => ws.once('open', done));
/** What a custom `fs.writev` was asked and answered. */
const custom = (answer) => {
  const calls = [];
  const own = {
    open: fs.open,
    close: fs.close,
    write: fs.write,
    writev(fd, buffers, pos, done) {
      calls.push(`${buffers.length}:${buffers.reduce((n, b) => n + b.length, 0)}@${pos}`);
      const all = Buffer.concat(buffers);
      answer(calls.length, fd, all, pos, (e, n) => done(e, n, buffers));
    },
  };
  return { fs: own, calls };
};
const short = (n, fd, all, pos, done) =>
  n === 1 ? fs.write(fd, all, 0, 4, pos, done) : fs.write(fd, all, 0, all.length, pos, done);
const ROWS = {
  members: () => {
    const ws = fs.createWriteStream('m');
    ws.end();
    return `${typeof ws._write},${typeof ws._writev},${Object.hasOwn(ws, '_writev')},${fs.WriteStream.prototype._writev.length}`;
  },
  'public fs.writev, writevSync, fsync, fsyncSync, fdatasync': () =>
    ['writev', 'writevSync', 'fsync', 'fsyncSync', 'fdatasync'].map((k) => typeof fs[k]).join(),
  'corked batch': () => trial({}, batch),
  'corked batch once open': () => trial({}, batch, { before: opened }),
  'writes before open': () => trial({}, pending),
  'writes in flight': () => trial({}, pending, { before: opened }),
  'two batches': () =>
    trial({}, (ws, cb) => {
      batch(ws, cb);
      batch(ws, cb);
      return ws.end(cb('end'));
    }),
  'batch then end': () =>
    trial({}, (ws, cb) => {
      batch(ws, cb);
      return ws.end('E', cb('end'));
    }),
  'batch at a start': () =>
    trial(
      { flags: 'r+', start: 2 },
      (ws, cb) => {
        batch(ws, cb);
        return ws.end(cb('end'));
      },
      {
        seed: 'xxxxxxxxxxxxxxxxxxxxxxx',
      },
    ),
  'batch past the end': () =>
    trial({ start: 4 }, (ws, cb) => {
      batch(ws, cb);
      return ws.end();
    }),
  'batch appended': () =>
    trial(
      { flags: 'a' },
      (ws, cb) => {
        batch(ws, cb);
        return ws.end();
      },
      { seed: 'old' },
    ),
  'batch over a fd mid-way': () =>
    trial(
      (file) => {
        const fd = fs.openSync(file, 'w');
        fs.writeSync(fd, 'HEAD');
        return { fd };
      },
      (ws, cb) => {
        batch(ws, cb);
        return ws.end();
      },
      { seed: '' },
    ),
  'empty chunks': () =>
    trial({}, (ws, cb) => {
      ws.cork();
      ws.write('', cb('1'));
      ws.write(Buffer.alloc(0), cb('2'));
      ws.uncork();
      ws.end(cb('end'));
    }),
  'a chunk changed after write': () =>
    trial(
      {},
      async (ws, cb) => {
        const b = Buffer.from('before');
        ws.write('in flight', cb('0'));
        ws.write(b, cb('1'));
        ws.write('x', cb('2'));
        await drained();
        b.fill('!');
        ws.end();
      },
      { before: opened },
    ),
  'over highWaterMark': () =>
    trial({ highWaterMark: 4 }, (ws, cb) => {
      cb(`w ${ws.write('abcd')} ${ws.write('e')}`)();
    }),
  'bad fd under a batch': () =>
    trial({}, batch, {
      before: async (ws) => fs.closeSync(await opened(ws)),
    }),
  'a fd opened for reading under a batch': () =>
    trial((file) => ({ fd: fs.openSync(file, 'r') }), batch, { seed: 'kept' }),
  'a directory under a batch': () =>
    trial(() => ({ fd: fs.openSync('.', 'r') }), batch, { seed: 'kept' }),
  'a custom writev': async () => {
    const c = custom((_n, fd, all, pos, done) => fs.write(fd, all, 0, all.length, pos, done));
    return `${await trial({ fs: c.fs }, (ws, cb) => {
      batch(ws, cb);
      return ws.end();
    })} ${c.calls}`;
  },
  'a short writev': async () => {
    const c = custom(short);
    return `${await trial({ fs: c.fs }, (ws, cb) => {
      batch(ws, cb);
      return ws.end();
    })} ${c.calls}`;
  },
  'a short writev at a start': async () => {
    const c = custom(short);
    return `${await trial({ fs: c.fs, start: 1 }, (ws, cb) => {
      batch(ws, cb);
      return ws.end();
    })} ${c.calls}`;
  },
  'a writev that fails after a short one': async () => {
    const c = custom((n, fd, all, pos, done) =>
      n === 1
        ? fs.write(fd, all, 0, 4, pos, done)
        : setImmediate(done, Object.assign(new Error('x'), { code: 'EX', syscall: 'writev' }), 0),
    );
    return `${await trial({ fs: c.fs }, batch)} ${c.calls}`;
  },
  'a writev that writes nothing': async () => {
    const c = custom((_n, _fd, _all, _pos, done) => setImmediate(done, null, 0));
    return `${await trial({ fs: c.fs }, batch)} ${c.calls}`;
  },
  'a custom fs with write alone': async () => {
    const own = { open: fs.open, close: fs.close, write: fs.write };
    return trial({ fs: own }, (ws, cb) => {
      batch(ws, cb);
      return ws.end();
    });
  },
  flush: () =>
    trial({ flush: true }, (ws, cb) => {
      batch(ws, cb);
      return ws.end(cb('end'));
    }),
  'flush, destroyed': () => trial({ flush: true }, (ws) => void ws.destroy(), { before: opened }),
  'flush of a bad fd': () =>
    trial({ flush: true }, (ws, cb) => void ws.end(cb('end')), {
      before: async (ws) => fs.closeSync(await opened(ws)),
    }),
  'flush, a custom fsync that fails': () =>
    trial(
      {
        flush: true,
        fs: {
          open: fs.open,
          close: fs.close,
          write: fs.write,
          fsync: (_fd, done) => setImmediate(done, Object.assign(new Error('x'), { code: 'EX' })),
        },
      },
      (ws, cb) => void ws.end('x', cb('end')),
    ),
  'flush not a boolean': () => trial({ flush: 'yes' }, () => {}),
  'flush, a custom fs without fsync': () =>
    trial({ flush: true, fs: { open: fs.open, close: fs.close, write: fs.write } }, () => {}),
  // A program's own `fs` functions are the ones the stream calls.
  'fs.write, fs.open, fs.close replaced': async () => {
    const real = { open: fs.open, write: fs.write, close: fs.close };
    const calls = [];
    for (const k of Object.keys(real))
      fs[k] = (...a) => {
        calls.push(k);
        return Reflect.apply(real[k], fs, a);
      };
    const got = await trial({}, (ws, cb) => void ws.end('x', cb('end')));
    Object.assign(fs, real);
    return `${calls} ${got}`;
  },
  'fs.write, fs.open, fs.close replaced, a batch': async () => {
    const real = { open: fs.open, write: fs.write, close: fs.close };
    const calls = [];
    for (const k of Object.keys(real))
      fs[k] = (...a) => {
        calls.push(k);
        return Reflect.apply(real[k], fs, a);
      };
    const got = await trial({}, (ws, cb) => {
      batch(ws, cb);
      ws.end();
    });
    Object.assign(fs, real);
    return `${calls} ${got}`;
  },
  'fs.writev set by the program': async () => {
    const c = custom((_n, fd, all, pos, done) => fs.write(fd, all, 0, all.length, pos, done));
    const had = Object.getOwnPropertyDescriptor(fs, 'writev');
    fs.writev = c.fs.writev;
    const got = await trial({}, (ws, cb) => {
      batch(ws, cb);
      ws.end();
    });
    if (had) fs.writev = had.value;
    else Reflect.deleteProperty(fs, 'writev');
    return `${got} ${c.calls}`;
  },
  'fs.writev set to null': async () => {
    const had = Object.getOwnPropertyDescriptor(fs, 'writev');
    const real = fs.write;
    let n = 0;
    fs.writev = null;
    fs.write = (...a) => {
      n++;
      return real(...a);
    };
    const ws = fs.createWriteStream('nowritev');
    for (const c of ['1', '2', '3']) ws.write(c);
    ws.end();
    await drained();
    fs.write = real;
    if (had) fs.writev = had.value;
    else Reflect.deleteProperty(fs, 'writev');
    return `${ws._writev} ${n} ${fs.readFileSync('nowritev', 'utf8')}`;
  },
  'a replaced fs.open that puts itself back by `this`': async () => {
    const real = fs.open;
    fs.open = function (...a) {
      this.open = real;
      a.at(-1)(Object.assign(new Error('x'), { code: 'EMFILE' }));
    };
    const log = [];
    fs.createWriteStream('once').on('error', (e) => log.push(e.code, fs.open === real));
    await drained();
    log.push(await trial({}, (ws) => void ws.end('x')));
    fs.open = real;
    return log.join();
  },
  'the `this` of a replaced fs.open': async () => {
    const real = fs.open;
    let self;
    fs.open = function (...a) {
      self = this;
      return Reflect.apply(real, fs, a);
    };
    await trial({}, (ws) => void ws.end('x'));
    fs.open = real;
    return self === fs;
  },
  'object mode: views, and what is none': async () => {
    const errors = [];
    const heard = (e) => errors.push(`uncaught ${e.code}: ${e.message}`);
    process.on('uncaughtException', heard);
    const views = await trial({ objectMode: true }, (ws) => {
      ws.cork();
      ws.write(new DataView(new ArrayBuffer(2)));
      ws.write(new Uint16Array([0x4142, 0x43]));
      ws.uncork();
      ws.end();
    });
    const none = fs.createWriteStream('none', { objectMode: true });
    none.on('error', (e) => errors.push(`error ${e.code}`));
    none.cork();
    none.write({ length: 1 });
    none.write({ length: 2 });
    none.uncork();
    await drained();
    process.off('uncaughtException', heard);
    return `${views} ${errors}`;
  },
  'flush, the file renamed in finish': async () => {
    const ws = fs.createWriteStream('o.tmp', { flush: true });
    const log = [];
    for (const n of EVENTS) ws.on(n, (a) => log.push(n === 'error' ? `error ${e2s(a)}` : n));
    ws.on('finish', () => fs.renameSync('o.tmp', 'o'));
    ws.end('x');
    await drained();
    return `${log} ${fs.readFileSync('o', 'utf8')} ${fs.existsSync('o.tmp')}`;
  },
  'flush, the file removed in finish': async () => {
    const ws = fs.createWriteStream('o2', { flush: true });
    const log = [];
    for (const n of EVENTS) ws.on(n, (a) => log.push(n === 'error' ? `error ${e2s(a)}` : n));
    ws.on('finish', () => fs.unlinkSync('o2'));
    ws.end('x');
    await drained();
    return `${log} ${fs.existsSync('o2')}`;
  },
  'flush, fs.fstat replaced': async () => {
    const real = fs.fstat;
    let n = 0;
    fs.fstat = () => {
      n++;
      throw new Error('mocked');
    };
    const got = await trial({ flush: true }, (ws) => void ws.end('x'));
    fs.fstat = real;
    return `${n} ${got}`;
  },
  'flush of a bad fd, close passing': async () => {
    const real = fs.close;
    fs.close = (_fd, done) => setImmediate(done, null);
    const got = await trial({ flush: true }, (ws, cb) => void ws.end(cb('end')), {
      before: async (ws) => fs.closeSync(await opened(ws)),
    });
    fs.close = real;
    return got;
  },
};
(async () => {
  for (const [name, run] of Object.entries(ROWS)) {
    let v;
    try {
      v = await run();
    } catch (e) {
      v = `threw ${e.code ?? e.name}: ${e.message}`;
    }
    console.log(`${name} => ${v}`);
  }
})();
