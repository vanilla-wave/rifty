import type { ParityCase } from '../../src/types.ts';

/**
 * Generated `rename(2)` ordering matrix: shape of `from` × shape of `to` × entry state (file,
 * directory, missing, link to each, loop, parent is a file, parent missing; plain, trailing `/`,
 * final `.`, final `..`, and root `/`, `/.`, `/..`). Linux walks both operands' parents (`from`,
 * then `to`), then checks `.`/`..`/root (`EBUSY`), then trailing-slash source directory, then
 * performs the rename. Each cell runs inside a nested `<ROOT>/jail/a/b` directory so no `..`
 * operand ever leaves `<ROOT>`.
 */
export default {
  cwd: '/project',
  code: `const P = require('process');
const fs = require('fs');
const ROOT = fs.realpathSync('.');
const OPERANDS = [
  'f', 'd', 'm', 'lf', 'ld', 'lm', 'lloop',
  'f/x', 'm/x', 'lm/x', 'lloop/x',
  'f/', 'd/', 'm/', 'lf/', 'ld/', 'lm/',
  'f/.', 'd/.', 'm/.', 'lf/.', 'ld/.',
  'f/..', 'd/..', 'm/..',
  '/', '/.', '/..',
];
const JAIL = ROOT + '/jail';
const WORK = JAIL + '/a/b';
const setup = () => {
  fs.rmSync(JAIL, { recursive: true, force: true });
  fs.mkdirSync(WORK + '/d', { recursive: true });
  fs.writeFileSync(WORK + '/f', 'F');
  fs.symlinkSync('f', WORK + '/lf');
  fs.symlinkSync('d', WORK + '/ld');
  fs.symlinkSync('m', WORK + '/lm');
  fs.symlinkSync('lloop', WORK + '/lloop');
};
for (const from of OPERANDS) {
  for (const to of OPERANDS) {
    setup();
    let out = 'ok';
    try {
      P.chdir(WORK);
      fs.renameSync(from, to);
    } catch (e) {
      out = e.code + '|' + e.syscall;
    } finally {
      P.chdir(ROOT);
    }
    console.log(from, '->', to, '=>', out);
  }
}
fs.rmSync(JAIL, { recursive: true, force: true });
`,
} satisfies ParityCase;
