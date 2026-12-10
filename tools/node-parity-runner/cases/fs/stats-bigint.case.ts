import type { ParityCase } from '../../src/types.ts';

/**
 * `{ bigint: true }` on every stat form (sync/callback/promise stat, lstat, fstat, FileHandle.stat, watchFile):
 * BigIntStats keys in Node order, every field a bigint, `*Ns` / `*Ms` agree with the number Stats of the same
 * entry, Date getters from the bigint ms, mode-derived is* checks; errors keep their priority (ENOENT, EBADF).
 */
const c: ParityCase = {
  cwd: '/project',
  code: `
    const fs = require('node:fs');
    fs.writeFileSync('file', 'hello');
    fs.mkdirSync('dir');
    const describe = (s, n) => [
      s.constructor.name,
      Object.keys(s).join(','),
      Object.keys(s).every((k) => typeof s[k] === 'bigint'),
      ['atime', 'mtime', 'ctime', 'birthtime'].map((t) =>
        s[t + 'Ns'] / 1000000n === s[t + 'Ms'] && s[t] instanceof Date && s[t].getTime() === Number(s[t + 'Ms']),
      ).join(','),
      ['mtime', 'ctime', 'birthtime'].map((t) => Number(s[t + 'Ms']) === Math.floor(n[t + 'Ms'])).join(','),
      ['dev', 'ino', 'mode', 'nlink', 'uid', 'gid', 'rdev', 'size', 'blksize', 'blocks'].every((k) => s[k] === BigInt(n[k])),
      [s.isFile(), s.isDirectory(), s.isSymbolicLink(), s.isFIFO(), s.isSocket(), s.isCharacterDevice(), s.isBlockDevice()].join(','),
    ].join(' | ');
    const n = fs.statSync('file');
    const nd = fs.statSync('dir');
    const fd = fs.openSync('file', 'r');
    console.log('statSync', describe(fs.statSync('file', { bigint: true }), n));
    console.log('statSync dir', describe(fs.statSync('dir', { bigint: true }), nd));
    console.log('lstatSync', describe(fs.lstatSync('file', { bigint: true }), n));
    console.log('fstatSync', describe(fs.fstatSync(fd, { bigint: true }), n));
    console.log('missing', fs.statSync('nope', { bigint: true, throwIfNoEntry: false }));
    const s = fs.statSync('file', { bigint: true });
    s.mtime = 'set';
    console.log('date setter', s.mtime, Object.keys(s).includes('mtime'));
    for (const bad of [() => fs.statSync('nope', { bigint: true }), () => fs.fstatSync(9999, { bigint: true })]) {
      try { bad(); } catch (e) { console.log('error', e.code, e.syscall); }
    }
    fs.stat('file', { bigint: true }, (err, st) => {
      console.log('stat cb', err, describe(st, n));
      fs.lstat('dir', { bigint: true }, (err2, st2) => {
        console.log('lstat cb', err2, describe(st2, nd));
        fs.fstat(fd, { bigint: true }, async (err3, st3) => {
          console.log('fstat cb', err3, describe(st3, n));
          fs.closeSync(fd);
          console.log('promises.stat', describe(await fs.promises.stat('file', { bigint: true }), n));
          console.log('promises.lstat', describe(await fs.promises.lstat('dir', { bigint: true }), nd));
          const fh = await fs.promises.open('file');
          console.log('fh.stat', describe(await fh.stat({ bigint: true }), n));
          await fh.close();
          await fs.promises.stat('nope', { bigint: true }).catch((e) => console.log('promise error', e.code));
          let calls = 0;
          fs.watchFile('later', { interval: 20, bigint: true }, (curr, prev) => {
            calls++;
            console.log('watchFile', calls, curr.constructor.name, typeof curr.size, curr.mtimeNs > 0n, prev.size, curr.isFile());
            if (calls === 1) fs.writeFileSync('later', 'x');
            else fs.unwatchFile('later');
          });
        });
      });
    });
  `,
};

export default c;
