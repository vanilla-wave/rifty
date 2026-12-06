// `node open-file.cjs <turns> [change,…] [base]`:  the file under an open descriptor changed in each way, at each moment:
// a read stream and a write stream just open, a read stream with a chunk delivered, a write stream with one
// landed, and the calls by descriptor. `<moment> <change> => <what the stream got>; <the directory after>`.
// With a `base`, every row's file is there already (a template's), the write streams' too.
// Nothing is in flight at a change (see `lifecycle.cjs`, `drained`).
const fs = require('node:fs');
const path = require('node:path');
const turns = Number(process.argv[2] ?? 0);
const only = process.argv[3] ? process.argv[3].split(',') : undefined;
const base = process.argv[4];
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done());
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
const A = 'AAAAAAAA';
const B = 'bbbb';
const CHANGES = {
  nothing: () => {},
  // In place: the same file.
  append: (f) => fs.appendFileSync(f, 'cc'),
  truncate: (f) => fs.truncateSync(f, 1),
  rewrite: (f) => fs.writeFileSync(f, B),
  copyOver: (f, d) => {
    fs.writeFileSync(`${d}/n`, B);
    return fs.copyFileSync(`${d}/n`, f);
  },
  writeByAnotherFd: (f) => {
    const fd = fs.openSync(f, 'r+');
    fs.writeSync(fd, B);
    fs.closeSync(fd);
  },
  utimes: (f) => fs.utimesSync(f, 1, 1),
  renameAwayAndBack: (f) => {
    fs.renameSync(f, `${f}.x`);
    return fs.renameSync(`${f}.x`, f);
  },
  // Node's `cp` unlinks what is there first.
  cpOver: (f, d) => {
    fs.writeFileSync(`${d}/n`, B);
    fs.cpSync(`${d}/n`, f);
  },
  cpOverTimes: (f, d) => {
    fs.writeFileSync(`${d}/n`, B);
    fs.cpSync(`${d}/n`, f, { preserveTimestamps: true });
  },
  cpOverPromise: async (f, d) => {
    fs.writeFileSync(`${d}/n`, B);
    await fs.promises.cp(`${d}/n`, f);
  },
  // No file at the path, or another one.
  unlink: (f) => fs.unlinkSync(f),
  unlinkRecreate: (f) => {
    fs.unlinkSync(f);
    return fs.writeFileSync(f, B);
  },
  renameAway: (f) => fs.renameSync(f, `${f}.moved`),
  renameAwayRecreate: (f) => {
    fs.renameSync(f, `${f}.moved`);
    return fs.writeFileSync(f, B);
  },
  renameOver: (f, d) => {
    fs.writeFileSync(`${d}/n`, B);
    return fs.renameSync(`${d}/n`, f);
  },
  rmDir: (_f, d) => fs.rmSync(d, { recursive: true }),
  renameDir: (_f, d) => fs.renameSync(d, `${d}.moved`),
  renameDirRecreate: (f, d) => {
    fs.renameSync(d, `${d}.moved`);
    fs.mkdirSync(d);
    return fs.writeFileSync(f, B);
  },
  unlinkDirectory: (f) => {
    fs.unlinkSync(f);
    return fs.mkdirSync(f);
  },
};
const e2s = (e) => e.code ?? e.feature ?? e.name;
const attempt = (f) => {
  try {
    const v = f();
    return v instanceof Promise ? v.catch((e) => `threw ${e2s(e)}`) : v;
  } catch (e) {
    return `threw ${e2s(e)}`;
  }
};
/** A callback call's outcome, as `attempt` gives a throw. */
const called = (f) =>
  new Promise((done) => f((e, v) => done(e ? `threw ${e2s(e)}` : (v ?? 'done'))));
const text = (b) => String(b).replaceAll('\0', '.');
const tree = (p) =>
  fs
    .readdirSync(p)
    .sort()
    .flatMap((n) =>
      fs.statSync(`${p}/${n}`).isDirectory()
        ? [`${n}/`, ...tree(`${p}/${n}`)]
        : [`${n}=${text(fs.readFileSync(`${p}/${n}`))}`],
    );
const reading = async (change, delivered, { seeded }) => {
  const rs = fs.createReadStream(seeded, { highWaterMark: 2 });
  let out = '';
  let err = '';
  rs.on('error', (e) => {
    err = ` error ${e2s(e)}`;
  });
  rs.once(delivered ? 'data' : 'open', (c) => {
    if (delivered) out += c;
    rs.pause();
  });
  await drained();
  await change();
  rs.on('data', (c) => {
    out += c;
  });
  rs.resume();
  await drained();
  return `${out}${err}`;
};
const writing = async (change, landed, { f }) => {
  const ws = fs.createWriteStream(f);
  let err = '';
  ws.on('error', (e) => {
    err = ` error ${e2s(e)}`;
  });
  if (landed) ws.write('1111');
  await drained();
  await change();
  ws.write('2222');
  await drained();
  ws.end('3333');
  await drained();
  return `bytesWritten=${ws.bytesWritten}${err}`;
};
const byFd =
  (flags, call) =>
  async (change, { seeded }) => {
    const fd = fs.openSync(seeded, flags);
    await change();
    const got = await attempt(() => call(fd));
    return `${got}${attempt(() => fs.closeSync(fd)) ?? ''}`;
  };
const buf = Buffer.alloc(4);
const MOMENTS = {
  'read stream open': (c, p) => reading(c, false, p),
  'read stream mid-way': (c, p) => reading(c, true, p),
  'write stream open': (c, p) => writing(c, false, p),
  'write stream mid-way': (c, p) => writing(c, true, p),
  readSync: byFd('r', (fd) => text(buf.subarray(0, fs.readSync(fd, buf, 0, 4, null)))),
  'readSync at': byFd('r', (fd) => text(buf.subarray(0, fs.readSync(fd, buf, 0, 4, 1)))),
  readFileSync: byFd('r', (fd) => text(fs.readFileSync(fd))),
  writeSync: byFd('r+', (fd) => fs.writeSync(fd, 'zz', 1)),
  appendingWriteSync: byFd('a', (fd) => fs.writeSync(fd, 'zz')),
  fstatSync: byFd('r', (fd) => fs.fstatSync(fd).size),
  ftruncateSync: byFd('r+', (fd) => fs.ftruncateSync(fd, 2) ?? 'done'),
  futimesSync: byFd('r+', (fd) => fs.futimesSync(fd, 5, 5) ?? 'done'),
  read: byFd('r', (fd) => called((cb) => fs.read(fd, Buffer.alloc(4), 0, 4, null, cb))),
  write: byFd('r+', (fd) => called((cb) => fs.write(fd, 'zz', 1, cb))),
  fstat: byFd('r', (fd) => called((cb) => fs.fstat(fd, (e, v) => cb(e, v?.size)))),
  ftruncate: byFd('r+', (fd) => called((cb) => fs.ftruncate(fd, 2, cb))),
};
if (process.argv[2] === 'list')
  console.log(
    JSON.stringify(
      Object.keys(MOMENTS).flatMap((m) => Object.keys(CHANGES).map((c) => `${m} ${c}`)),
    ),
  );
else
  (async () => {
    for (const [moment, run] of Object.entries(MOMENTS))
      for (const [name, change] of Object.entries(CHANGES)) {
        if (only !== undefined ? !only.includes(name) : name.startsWith('cp') && base === undefined)
          continue;
        const root = `${base ?? ''}${moment} ${name}`.replaceAll(' ', '-');
        const d = `${root}/d`;
        fs.mkdirSync(d, { recursive: true });
        const f = path.join(d, 'f');
        if (base === undefined && !moment.startsWith('write stream')) fs.writeFileSync(f, A);
        const got = await run(() => change(f, d), { f, seeded: f });
        console.log(`${moment} ${name} => ${got}; ${tree(root).join(' ')}`);
      }
  })();
