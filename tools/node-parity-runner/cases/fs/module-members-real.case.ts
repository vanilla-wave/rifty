import type { ParityCase } from '../../src/types.ts';

/**
 * `fs` members this PR made real (each was `undefined` or a gap): `accessSync`, `exists` (an invalid path calls back
 * false at once), `rmdir`/`utimes`/`lutimes`/`cp` callbacks, `fsync`/`fdatasync` and their sync forms on a store
 * nothing persists, `writev`/`readv` both forms, `writeFile`/`appendFile` on an fd, sync and callback, `mkdtempDisposable`
 * both forms, `_toUnixTimestamp`, `lchmod` (`undefined` on Linux; the promise rejects).
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const err = (e) => (e ? [e.constructor.name, e.code, e.syscall, e.message].join('|') : 'none');
const t = (n, f) => { try { const r = f(); console.log(n, r === undefined ? 'undefined' : JSON.stringify(r)); } catch (e) { console.log(n, err(e)); } };
fs.writeFileSync('f', 'abc');
t('accessSync', () => fs.accessSync('f'));
t('accessSync missing', () => fs.accessSync('nope'));
t('accessSync bad mode', () => fs.accessSync('f', 99));
t('accessSync mode string', () => fs.accessSync('f', '1'));
t('accessSync mode NaN', () => fs.accessSync('f', NaN));
t('access callback mode 8', () => fs.access('f', 8, () => {}));
t('access callback missing path first', () => fs.access(123, 8, () => {}));
t('_toUnixTimestamp', () => [fs._toUnixTimestamp(1.5), fs._toUnixTimestamp(new Date(2000)), fs._toUnixTimestamp('3')]);
t('_toUnixTimestamp bad', () => fs._toUnixTimestamp({}));
const fd = fs.openSync('f', 'r+');
t('fsyncSync', () => fs.fsyncSync(fd));
t('fdatasyncSync', () => fs.fdatasyncSync(fd));
t('fsyncSync bad', () => fs.fsyncSync(9999));
t('writevSync', () => [fs.writevSync(fd, [Buffer.from('X'), Buffer.from('YZ')], 1), fs.readFileSync('f', 'latin1')]);
t('writevSync bad', () => fs.writevSync(fd, ['s']));
const bufs = [Buffer.alloc(2), Buffer.alloc(3)];
t('readvSync', () => [fs.readvSync(fd, bufs, 0), bufs.map(String)]);
t('writeFileSync fd', () => { fs.writeFileSync(fd, 'Q'); return fs.readFileSync('f', 'latin1'); });
t('appendFileSync fd', () => { fs.appendFileSync(fd, 'R'); return fs.readFileSync('f', 'latin1'); });
const d = fs.mkdtempDisposableSync('tmp-');
t('mkdtempDisposableSync', () => [Object.keys(d).join(','), typeof d.remove, typeof d[Symbol.dispose], fs.existsSync(d.path), d.path.startsWith(process.cwd())]);
d.remove(); t('removed', () => fs.existsSync(d.path));
t('lchmod', () => [fs.lchmod, fs.lchmodSync, 'lchmod' in fs]);
const seq = [];
// One request at a time: two threadpool requests in flight complete in either order (Node 1/40 swapped).
fs.exists('f', (a) => {
  seq.push(\`exists \${a}\`);
  fs.exists('nope', (b) => {
    seq.push(\`exists missing \${b}\`);
    rest();
  });
});
fs.exists(123, (a) => seq.push(\`exists bad \${a}\`));
seq.push('after exists calls');
const rest = () => {
fs.mkdirSync('rd');
fs.rmdir('rd', (e) => {
  seq.push(\`rmdir \${err(e)} \${fs.existsSync('rd')}\`);
  fs.utimes('f', 1000, new Date(2000000), (e2) => {
    seq.push(\`utimes \${err(e2)} \${fs.statSync('f').mtimeMs} \${fs.statSync('f').atimeMs}\`);
    fs.lutimes('nope', 1, 1, (e3) => {
      seq.push(\`lutimes missing \${err(e3)}\`);
      fs.cp('f', 'g', (e4) => {
        seq.push(\`cp \${err(e4)} \${fs.readFileSync('g', 'latin1')}\`);
        fs.fsync(fd, (e5) => {
          seq.push(\`fsync \${err(e5)}\`);
          fs.fdatasync(9999, (e6) => {
            seq.push(\`fdatasync bad \${err(e6)}\`);
            fs.writev(fd, [Buffer.from('w')], 0, (e7, n, b) => {
              seq.push(\`writev \${err(e7)} \${n} \${b.length}\`);
              fs.readv(fd, [Buffer.alloc(1)], 0, async (e8, n2, b2) => {
                seq.push(\`readv \${err(e8)} \${n2} \${String(b2[0])}\`);
                await new Promise((r) => fs.appendFile(fd, 'A', (e12) => { seq.push(\`appendFile fd \${err(e12)} \${fs.readFileSync('f', 'latin1')}\`); r(); }));
                await new Promise((r) => fs.writeFile(fd, 'B', (e13) => { seq.push(\`writeFile fd \${err(e13)} \${fs.readFileSync('f', 'latin1')}\`); r(); }));
                fs.closeSync(fd);
                const p = await fs.promises.mkdtempDisposable('ptmp-');
                seq.push(\`promises.mkdtempDisposable \${Object.keys(p).join(',')} \${typeof p[Symbol.asyncDispose]} \${fs.existsSync(p.path)}\`);
                await p.remove();
                seq.push(\`removed \${fs.existsSync(p.path)}\`);
                await fs.promises.access('f', 99).catch((e10) => seq.push(\`promises.access mode 99 \${err(e10)}\`));
                await fs.promises.lutimes('nope', 1, 1).catch((e11) => seq.push(\`promises.lutimes missing \${err(e11)}\`));
                await fs.promises.lchmod('f', 0o644).catch((e9) => seq.push(\`promises.lchmod \${err(e9)}\`));
                console.log(seq.join('\\n'));
              });
            });
          });
        });
      });
    });
  });
});
};
`,
};

export default c;
