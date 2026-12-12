import type { ParityCase } from '../../src/types.ts';

/**
 * `COPYFILE_FICLONE_FORCE` where the filesystem has no reflinks (Node 24.16.0 on ext4: `ENOTSUP`, errno -95): the
 * open errors first (source missing or a directory, destination a directory, its parent missing or a file,
 * `COPYFILE_EXCL` on an existing one), then `ENOTSUP` with the destination removed; onto itself succeeds
 * untouched. `COPYFILE_FICLONE` copies. All three forms.
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const { COPYFILE_FICLONE_FORCE: F, COPYFILE_FICLONE: C, COPYFILE_EXCL: E } = fs.constants;
const err = (e) => [e.code, e.errno, e.syscall, e.message].join('|');
fs.writeFileSync('a', 'x');
fs.mkdirSync('d');
const t = (n, s, d, m = F) => {
  try { fs.copyFileSync(s, d, m); console.log(n, 'ok'); } catch (e) { console.log(n, err(e)); }
};
t('new destination', 'a', 'n');
console.log('left', fs.existsSync('n'));
fs.writeFileSync('old', 'old');
t('existing destination', 'a', 'old');
console.log('left', fs.existsSync('old'));
t('src missing', 'nope', 'z');
t('src dir', 'd', 'z');
t('dst dir', 'a', 'd');
t('dst parent missing', 'a', 'no/z');
t('dst parent file', 'a', 'a/z');
fs.writeFileSync('ex', 'ex');
t('excl existing', 'a', 'ex', F | E);
t('excl new', 'a', 'n2', F | E);
t('onto itself', 'a', 'a');
console.log('a', fs.readFileSync('a', 'utf8'));
t('ficlone', 'a', 'c', C);
console.log('c', fs.readFileSync('c', 'utf8'));
fs.copyFile('a', 'cb', F, (e) => {
  console.log('callback', err(e), fs.existsSync('cb'));
  fs.promises.copyFile('a', 'p', F).catch((e2) => console.log('promise', err(e2), fs.existsSync('p')));
});
// Destination link & shape cases (COPYFILE_FICLONE_FORCE and with COPYFILE_EXCL).
const cases = [
  ['same via link dst', 'a', 'la', F],
  ['same via link src', 'la', 'a', F],
  ['link to other file', 'a', 'lb', F],
  ['dangling link', 'a', 'ldang', F],
  ['link to dir', 'a', 'ld', F],
  ['link body file/', 'a', 'laslash', F],
  ['link body dangling/', 'a', 'ldangslash', F],
  ['link loop', 'a', 'loop', F],
  ['slashed file', 'a', 'a/', F],
  ['slashed dir', 'a', 'd/', F],
  ['excl file/.', 'a', 'a/.', F | E],
  ['excl missing/.', 'a', 'no/.', F | E],
  ['excl dir/.', 'a', 'd/.', F | E],
  ['excl dangling', 'a', 'ldang', F | E],
  ['src dir dst file/z', 'd', 'a/z', F],
  ['src dir excl existing', 'd', 'b', F | E],
  ['src dir new', 'd', 'newf', F],
];
const statKind = (p) => {
  try {
    const s = fs.lstatSync(p);
    return s.isSymbolicLink() ? 'L:' + fs.readlinkSync(p) : s.isDirectory() ? 'D' : 'F:' + fs.readFileSync(p, 'utf8');
  } catch {
    return 'NONE';
  }
};
for (const [label, s, d, m] of cases) {
  fs.rmSync('sub', { recursive: true, force: true });
  fs.mkdirSync('sub/d', { recursive: true });
  fs.writeFileSync('sub/a', 'A');
  fs.writeFileSync('sub/b', 'B');
  fs.symlinkSync('a', 'sub/la');
  fs.symlinkSync('b', 'sub/lb');
  fs.symlinkSync('nope', 'sub/ldang');
  fs.symlinkSync('d', 'sub/ld');
  fs.symlinkSync('a/', 'sub/laslash');
  fs.symlinkSync('nope/', 'sub/ldangslash');
  fs.symlinkSync('loop', 'sub/loop');
  let out = 'ok';
  try {
    fs.copyFileSync('sub/' + s, 'sub/' + d, m);
  } catch (e) {
    out = e.code + '|' + e.errno + '|' + e.syscall;
  }
  const snap = ['a', 'b', 'la', 'lb', 'ldang', 'nope', 'newf'].map((k) => k + '=' + statKind('sub/' + k)).join(' ');
  console.log('link-case', label, '=>', out, '::', snap);
}
fs.rmSync('sub', { recursive: true, force: true });
`,
};

export default c;
