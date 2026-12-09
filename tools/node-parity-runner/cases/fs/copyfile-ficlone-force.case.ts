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
`,
};

export default c;
