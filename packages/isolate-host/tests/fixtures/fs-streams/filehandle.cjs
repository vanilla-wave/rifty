// Streams made from a `FileHandle` (`fh.createReadStream`/`createWriteStream`/`readLines`): bytes, the handle's
// refs and 'close', `autoClose:false`, options taken at the call, a closed handle. `<row> => <value>`.
const fs = require('node:fs');
const { open } = fs.promises;
const say = (name, v) => console.log(`${name} => ${v}`);
const err = (e) => (e ? [e.constructor.name, e.code, e.syscall, e.message].join('|') : 'none');
const turns = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
(async () => {
  fs.writeFileSync('f', 'line1\nline2\r\nline3');
  const fh = await open('f');
  const events = [];
  fh.on('close', () => events.push('fh close'));
  const rs = fh.createReadStream({ encoding: 'utf8', start: 1 });
  say(
    'read stream made',
    `${rs.constructor.name} ${rs instanceof fs.ReadStream} ${rs.fd === fh} ${rs.path}`,
  );
  let data = '';
  rs.on('data', (d) => {
    data += d;
  });
  rs.on('close', () => events.push('rs close'));
  // The stream's 'close' follows its fd's close (a threadpool close in Node): no count of turns waits for it.
  await new Promise((r) => rs.on('close', r));
  say('read stream', `${JSON.stringify(data)} ${fh.fd} ${events}`);

  const w = await open('out', 'w');
  const ws = w.createWriteStream();
  ws.write('a');
  ws.end('b');
  await new Promise((r) => ws.on('close', r));
  say('write stream', `${fs.readFileSync('out', 'latin1')} ${w.fd} ${ws.bytesWritten}`);

  const keep = await open('out', 'r+');
  const ws2 = keep.createWriteStream({ autoClose: false, start: 1 });
  ws2.end('Z');
  await new Promise((r) => ws2.on('finish', r));
  await turns();
  say('autoClose false', `${fs.readFileSync('out', 'latin1')} ${keep.fd !== -1}`);

  const lines = [];
  const l = await open('f');
  try {
    for await (const line of l.readLines()) lines.push(line);
    say('readLines, for await', `${JSON.stringify(lines)} ${l.fd}`);
  } catch (e) {
    say('readLines, for await', err(e));
    await l.close();
  }
  const l2 = await open('f');
  const lr = l2.readLines({ encoding: 'latin1', start: 6 });
  const got = [];
  lr.on('line', (x) => got.push(x));
  await new Promise((r) => lr.on('close', r));
  await turns();
  say('readLines options', `${JSON.stringify(got)} ${l2.fd}`);

  // Options changed right after the call: the stream took them at the call.
  const m = await open('f');
  const mo = { encoding: 'latin1', start: 2, end: 4 };
  const ms = m.createReadStream(mo);
  mo.start = 0;
  mo.end = 9;
  mo.encoding = 'hex';
  let mread = '';
  for await (const d of ms) mread += d;
  const lo = { encoding: 'latin1', start: 6 };
  const ml = (await open('f')).readLines(lo);
  lo.start = 0;
  const mlines = [];
  ml.on('line', (x) => mlines.push(x));
  await new Promise((r) => ml.on('close', r));
  say('options changed after the call', `${JSON.stringify(mread)} ${JSON.stringify(mlines)}`);

  const c = await open('f');
  await c.close();
  try {
    c.createReadStream();
    say('closed handle stream', 'made');
  } catch (e) {
    say('closed handle stream', err(e));
  }
  const c2 = await open('f');
  const rs2 = c2.createReadStream();
  const seen = [];
  rs2.on('error', (e) => seen.push(`error ${e.code}`)).on('close', () => seen.push('close'));
  rs2.on('data', (d) => seen.push(`data ${d.length}`));
  const rs2Closed = new Promise((r) => rs2.on('close', r));
  await c2.close();
  seen.push('handle closed');
  await rs2Closed;
  say('handle closed under a stream', seen);
  try {
    fs.createReadStream(null, { fd: fh, fs: {} });
  } catch (e) {
    say('handle with fs', err(e));
  }
})();
