/**
 * A live, never-aborted `signal` is no signal: `fs.readFile`/`writeFile`/`appendFile`, callback and
 * `fs.promises`, × target (a file, a missing file, a directory, a non-int32 number, a caller's fd but
 * for a callback write) × flag × encoding, each run without a signal and with
 * `new AbortController().signal`. Printed: the outcome without, `same` or the outcome with, the file
 * after. Not here: a callback write to an fd (backlog runtime-js/fs-write-file-family-fd-target), a
 * promise write of zero bytes to a read-only flag (Node `ok`, rifty `EBADF`, both with and without a
 * signal: backlog runtime-js/fs-write-data-argument-types).
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const out = (e, v) =>
      e ? (e.code || e.name) : 'ok' + (v === undefined ? '' : typeof v === 'string' ? ' ' + JSON.stringify(v) : ' bytes ' + v.length);
    const file = (p) => (fs.existsSync(p) && fs.statSync(p).isFile() ? JSON.stringify(fs.readFileSync(p, 'utf8')) : '-');
    const forms = {
      readFile: (p, o, cb) => fs.readFile(p, o, cb),
      writeFile: (p, o, cb) => fs.writeFile(p, 'x', o, cb),
      appendFile: (p, o, cb) => fs.appendFile(p, 'x', o, cb),
      'promises.readFile': (p, o, cb) => fs.promises.readFile(p, o).then((v) => cb(null, v), cb),
      'promises.writeFile': (p, o, cb) => fs.promises.writeFile(p, 'x', o).then(() => cb(null), cb),
      'promises.appendFile': (p, o, cb) => fs.promises.appendFile(p, 'x', o).then(() => cb(null), cb),
    };
    const reset = () => {
      fs.rmSync('t', { recursive: true, force: true });
      fs.mkdirSync('t/d', { recursive: true });
      fs.writeFileSync('t/a.txt', 'abc');
    };
    const run = (form, target, options) =>
      new Promise((resolve) => {
        reset();
        let p = target;
        let fd;
        if (target === 'fd') p = fd = fs.openSync('t/a.txt', 'r');
        const done = (e, v) => {
          if (fd !== undefined) fs.closeSync(fd);
          resolve(out(e, v) + ' file=' + file(target === 'fd' ? 't/a.txt' : String(target)));
        };
        try {
          forms[form](p, options, done);
        } catch (e) {
          done(e);
        }
      });
    (async () => {
      for (const form of Object.keys(forms)) {
        const read = form.endsWith('readFile');
        const targets = ['t/a.txt', 't/m.txt', 't/d', 1.5, ...(read || form.startsWith('promises.') ? ['fd'] : [])];
        for (const target of targets)
          for (const flag of [undefined, 'r', 'a', 'w', 'r+', 'wx'])
            for (const encoding of [undefined, 'utf8', 'hex', 'buffer']) {
              // Zero bytes (\`'x'\` as hex) to a read-only flag: declared, backlog
              // runtime-js/fs-write-data-argument-types (with or without a signal).
              if (form.startsWith('promises.') && !read && flag === 'r' && encoding === 'hex') continue;
              const o = {};
              if (flag !== undefined) o.flag = flag;
              if (encoding !== undefined) o.encoding = encoding;
              const none = await run(form, target, o);
              const live = await run(form, target, { ...o, signal: new AbortController().signal });
              console.log(form + ' ' + target + ' ' + flag + ' ' + encoding + ': ' + none + (live === none ? ' | same' : ' | live ' + live));
            }
      }
      console.log('end');
    })();
  `,
};

export default c;
