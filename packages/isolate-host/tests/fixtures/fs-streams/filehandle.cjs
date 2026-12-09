// Streams made from a `FileHandle` (`fh.createReadStream`/`createWriteStream`/`readLines`): bytes, the handle's
// refs and 'close', `autoClose:false`, a closed handle. `<row> => <value>`.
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
  await new Promise((r) => rs.on('end', r));
  await turns();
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
  await c2.close();
  seen.push('handle closed');
  await turns(5);
  say('handle closed under a stream', seen);
  try {
    fs.createReadStream(null, { fd: fh, fs: {} });
  } catch (e) {
    say('handle with fs', err(e));
  }
})();
