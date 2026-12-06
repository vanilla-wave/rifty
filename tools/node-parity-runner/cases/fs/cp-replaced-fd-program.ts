/**
 * An fd whose file `cp` replaced. Node's keeps the unlinked file; rifty's is a path (ADR-0576), so it
 * answers `ENOENT` and never reaches the new file. `*Node` is live Node v24.16.0's stdout.
 */
export const cpReplacedFd = `const fs = require('node:fs');
const show = (fn) => { try { return String(fn()); } catch (e) { return e.code + ' ' + e.syscall; } };
const called = (f) => new Promise((resolve) => f((e, v) => resolve(e ? e.code + ' ' + e.syscall : String(v))));
const row = async (label, copy) => {
  fs.rmSync('x', { recursive: true, force: true });
  fs.mkdirSync('x/s', { recursive: true });
  fs.mkdirSync('x/t');
  fs.writeFileSync('x/s/f', 'NEW');
  fs.writeFileSync('x/t/f', 'OLDER');
  const fd = fs.openSync('x/t/f', 'r+');
  const cb = fs.openSync('x/t/f', 'r+');
  const zero = fs.openSync('x/t/f', 'a');
  await copy();
  const sync = [
    show(() => { const b = Buffer.alloc(9); return b.toString('latin1', 0, fs.readSync(fd, b, 0, 9, 0)); }),
    show(() => fs.readFileSync(fd, 'latin1')),
    show(() => fs.writeSync(fd, 'W', 0)),
    show(() => fs.writeSync(zero, '')),
    show(() => fs.fstatSync(fd).size),
    show(() => fs.ftruncateSync(fd, 1)),
    show(() => fs.futimesSync(fd, 1, 1)),
    show(() => fs.closeSync(fd)),
  ];
  const callback = [
    await called((d) => { const b = Buffer.alloc(9); fs.read(cb, b, 0, 9, 0, (e, n) => d(e, e || b.toString('latin1', 0, n))); }),
    await called((d) => fs.readFile(cb, 'latin1', d)),
    await called((d) => fs.write(cb, 'C', 0, d)),
    await called((d) => fs.fstat(cb, (e, st) => d(e, e || st.size))),
    await called((d) => fs.ftruncate(cb, 2, d)),
    await called((d) => fs.futimes(cb, 2, 2, d)),
  ];
  fs.closeSync(cb);
  console.log(label, JSON.stringify(sync), JSON.stringify(callback), fs.readFileSync('x/t/f', 'latin1'), fs.statSync('x/t/f').mtimeMs > 2000);
  fs.closeSync(zero);
};
(async () => {
  await row('cpSync file', async () => fs.cpSync('x/s/f', 'x/t/f'));
  await row('cpSync tree filter', async () => fs.cpSync('x/s', 'x/t', { recursive: true, filter: () => true }));
  await row('promises.cp file', () => fs.promises.cp('x/s/f', 'x/t/f'));
  await row('promises.cp tree', () => fs.promises.cp('x/s', 'x/t', { recursive: true }));
  // The same bytes copied again over a file an fd reads (rifty: the copy's outcome, not the content).
  fs.writeFileSync('same', 'SAME');
  fs.writeFileSync('again', 'SAME');
  const reader = fs.openSync('again', 'r');
  fs.cpSync('same', 'again');
  console.log('identical bytes', show(() => fs.readFileSync(reader, 'latin1')));
})();
`;

const lines = (outcomes: string): string =>
  ['cpSync file', 'cpSync tree filter', 'promises.cp file', 'promises.cp tree']
    .map((label) => `${label} ${outcomes}\n`)
    .join('');

export const cpReplacedFdNode = `${lines(
  '["OLDER","OLDER","1","0","5","undefined","undefined","undefined"] ["W","W","1","1","undefined","undefined"] NEW true',
)}identical bytes SAME\n`;

export const cpReplacedFdRifty = `${lines(
  '["ENOENT read","ENOENT read","ENOENT write","0","ENOENT fstat","ENOENT ftruncate","ENOENT futime","undefined"] ["ENOENT read","ENOENT read","ENOENT write","ENOENT fstat","ENOENT ftruncate","ENOENT futime"] NEW true',
)}identical bytes ENOENT read\n`;

/**
 * The destination's identity after a copy: Node's unlink gives a new file, rifty writes in place
 * (declared: runtime-js/fs-cp-replaced-file-identity). The last two rows are in place in Node too.
 */
export const cpIdentity = `const fs = require('node:fs');
const row = async (label, copy) => {
  fs.rmSync('x', { recursive: true, force: true });
  fs.mkdirSync('x/s', { recursive: true });
  fs.mkdirSync('x/t');
  fs.writeFileSync('x/s/f', 'NEW');
  fs.writeFileSync('x/t/f', 'OLDER');
  const held = fs.openSync('x/t/f', 'r');
  const before = fs.statSync('x/t/f');
  await new Promise((resolve) => setTimeout(resolve, 30));
  await copy();
  const after = fs.statSync('x/t/f');
  console.log(label, after.ino === before.ino ? 'same ino' : 'new ino', after.birthtimeMs === before.birthtimeMs ? 'same birthtime' : 'new birthtime', fs.readFileSync('x/t/f', 'latin1'));
  fs.closeSync(held);
};
(async () => {
  await row('cpSync file', async () => fs.cpSync('x/s/f', 'x/t/f'));
  await row('cpSync tree filter', async () => fs.cpSync('x/s', 'x/t', { recursive: true, filter: () => true }));
  await row('promises.cp file', () => fs.promises.cp('x/s/f', 'x/t/f'));
  await row('promises.cp tree', () => fs.promises.cp('x/s', 'x/t', { recursive: true }));
  await row('cpSync tree', async () => fs.cpSync('x/s', 'x/t', { recursive: true }));
  await row('copyFileSync', async () => fs.copyFileSync('x/s/f', 'x/t/f'));
})();
`;

const IN_PLACE =
  'cpSync tree same ino same birthtime NEW\ncopyFileSync same ino same birthtime NEW\n';
export const cpIdentityNode = `${lines('new ino new birthtime NEW')}${IN_PLACE}`;
export const cpIdentityRifty = `${lines('same ino same birthtime NEW')}${IN_PLACE}`;

/** The copy in another process: that realm's fd table is not this one's (ADR-0576), Node's line beside it. */
export const cpOtherProcess = `const fs = require('node:fs');
const { spawn } = require('node:child_process');
fs.writeFileSync('a', 'NEW');
fs.writeFileSync('b', 'OLDER');
fs.writeFileSync('child.js', "require('node:fs').cpSync('a', 'b');");
const fd = fs.openSync('b', 'r');
spawn('node', ['child.js'], { stdio: 'ignore' }).on('close', (code) => {
  const b = Buffer.alloc(9);
  console.log(code, b.toString('latin1', 0, fs.readSync(fd, b, 0, 9, 0)));
});
`;
export const cpOtherProcessNode = '0 OLDER\n';
export const cpOtherProcessRifty = '0 NEW\n';
