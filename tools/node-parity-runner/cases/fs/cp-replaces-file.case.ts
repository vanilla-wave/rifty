import type { ParityCase } from '../../src/types.ts';

/**
 * `cp` over an existing file unlinks it first: an fd opened before the copy neither reads nor writes
 * the new file. `cpSync` of a directory without a filter and `copyFile` overwrite in place, as Node
 * does. What rifty's fd then does, and the file's identity: `cp-replaced-fd-program.ts`.
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const sync = async (s, d, o) => fs.cpSync(s, d, o);
    const promise = (s, d, o) => fs.promises.cp(s, d, o);
    const at = (fd, fn) => { try { return fn(fd); } catch (e) { return e.code; } };
    const row = async (label, copy, from, to, options) => {
      fs.rmSync('x', { recursive: true, force: true });
      for (const [p, text] of [['x/s/f', 'NEW'], ['x/s/in/g', 'G-NEW'], ['x/s/add', 'ADD'], ['x/t/f', 'OLDER'], ['x/t/in/g', 'G-OLDER'], ['x/t/keep', 'KEEP']]) {
        fs.mkdirSync(require('node:path').dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
      }
      const fds = {};
      for (const f of ['x/t/f', 'x/t/in/g', 'x/t/keep']) { fds[f] = fs.openSync(f, 'r+'); }
      let outcome = 'ok';
      try { await copy(from, to, options); } catch (e) { outcome = e.code; }
      const out = [];
      for (const [f, fd] of Object.entries(fds)) {
        const b = Buffer.alloc(16);
        const seen = at(fd, () => b.toString('latin1', 0, fs.readSync(fd, b, 0, 16, 0)));
        const ino = at(fd, () => fs.fstatSync(fd).ino);
        out.push([f, seen === fs.readFileSync(f, 'latin1') ? 'fd reads it' : 'fd does not', ino === fs.statSync(f).ino ? 'fstat it' : 'not']);
        at(fd, () => fs.writeSync(fd, 'W', 0));
        at(fd, () => fs.ftruncateSync(fd, 4));
        at(fd, () => fs.futimesSync(fd, 1000, 1000));
        out.push([fs.readFileSync(f, 'latin1'), fs.statSync(f).mtimeMs === 1000000]);
        fs.closeSync(fd);
      }
      console.log(label, outcome, JSON.stringify(out), fs.readdirSync('x/t').join());
    };
    (async () => {
      for (const [name, copy] of Object.entries({ sync, promise })) {
        for (const options of [undefined, { recursive: true }, { force: true }, { preserveTimestamps: true }, { filter: () => true }, { filter: () => false }, { force: false }, { errorOnExist: true }])
          await row(name + ' file ' + Object.keys(options ?? {}), copy, 'x/s/f', 'x/t/f', options);
        await row(name + ' file errorOnExist no force', copy, 'x/s/f', 'x/t/f', { force: false, errorOnExist: true });
        for (const options of [{ recursive: true }, { recursive: true, filter: () => true }, { recursive: true, preserveTimestamps: true }, { recursive: true, force: false }, { recursive: true, errorOnExist: true }])
          await row(name + ' tree ' + Object.keys(options), copy, 'x/s', 'x/t', options);
        await row(name + ' absent source', copy, 'x/none', 'x/t/f', undefined);
      }
      await row('copyFileSync', async (s, d) => fs.copyFileSync(s, d), 'x/s/f', 'x/t/f');
      await row('promises.copyFile', (s, d) => fs.promises.copyFile(s, d), 'x/s/f', 'x/t/f');
      await row('copyFile', (s, d) => new Promise((r) => fs.copyFile(s, d, r)), 'x/s/f', 'x/t/f');

      // A name freed by the copy and taken again: the old fd stays off it; a new open is the new file.
      fs.writeFileSync('a', 'A');
      fs.writeFileSync('b', 'OLD');
      const old = fs.openSync('b', 'r+');
      fs.cpSync('a', 'b');
      const fresh = fs.openSync('b', 'r+');
      fs.writeSync(fresh, 'F', 0);
      at(old, () => fs.writeSync(old, 'X', 0));
      fs.cpSync('a', 'c');
      console.log(fs.readFileSync('b', 'utf8'), fs.readFileSync(fresh, 'utf8'), fs.readFileSync('c', 'utf8'));
      // An fd on the source is untouched.
      const src = fs.openSync('a', 'r');
      fs.cpSync('a', 'b');
      console.log(fs.readFileSync(src, 'utf8'));
    })();
  `,
};

export default c;
