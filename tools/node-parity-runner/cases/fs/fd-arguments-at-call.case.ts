import type { ParityCase } from '../../src/types.ts';

/**
 * Arguments an fd member takes at the call: `writev`/`readv`'s buffer list (an element replaced after the call
 * is not the one written or filled), `FileHandle.stat`'s `bigint`; `ftruncate`'s `len` as Node's
 * `validateInteger` then clamped at 0 (a non-number throws at the call, never truncates to 0).
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const err = (e) => [e.constructor.name, e.code, e.message].join('|');
const swap = (list) => { const old = list[0]; list[0] = Buffer.from('BBB'); return old; };
(async () => {
  fs.writeFileSync('f', 'abcdef');
  const h = await fs.promises.open('f', 'r+');
  const w = [Buffer.from('AAA')]; const pw = h.writev(w, 0); swap(w); await pw;
  console.log('handle writev', fs.readFileSync('f', 'latin1'));
  const r = [Buffer.alloc(3)]; const pr = h.readv(r, 3); const old = swap(r); await pr;
  console.log('handle readv', old.toString('latin1'), r[0].toString('latin1'));
  const o = { bigint: false }; const ps = h.stat(o); o.bigint = true;
  console.log('handle stat', typeof (await ps).size);
  await h.close();
  const fd = fs.openSync('f', 'r+');
  const r2 = [Buffer.alloc(3)];
  await new Promise((done) => { fs.readv(fd, r2, 0, (e, n, bufs) => { console.log('readv', e, n, bufs === r2, old2.toString('latin1'), bufs[0].toString('latin1')); done(); }); var old2 = swap(r2); });
  for (const len of ['5', null, 2.5, -1, 2 ** 53]) {
    fs.writeFileSync('t', 'abcdef');
    try { fs.ftruncateSync(fd, len); console.log('ftruncateSync', String(len), fs.statSync('f').size); } catch (e) { console.log('ftruncateSync', String(len), err(e)); }
    try { await new Promise((done) => fs.ftruncate(fd, len, (e) => { console.log('ftruncate cb', String(len), e && e.code, fs.statSync('f').size); done(); })); } catch (e) { console.log('ftruncate', String(len), err(e)); }
    fs.writeFileSync('f', 'abcdef');
  }
  console.log('ftruncate default', await new Promise((done) => fs.ftruncate(fd, (e) => done(e))), fs.statSync('f').size);
  fs.closeSync(fd);
})();
`,
};

export default c;
