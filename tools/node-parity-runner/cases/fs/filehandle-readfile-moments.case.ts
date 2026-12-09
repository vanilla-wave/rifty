import type { ParityCase } from '../../src/types.ts';

/**
 * A handle's `readFile`/`writeFile` (`readFileHandle`/`writeFileHandle`): the encoding refused before a byte
 * is read, an abort after the call reads nothing (checked by what the handle's offset left), a view's write
 * checks the signal before each write and an iterable's after, a closed handle's `fd` -1 out of range.
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const err = (e) => [e.constructor.name, e.code, e.syscall, e.message].join('|');
(async () => {
  fs.writeFileSync('f', 'abcdef');
  const h = await fs.promises.open('f');
  console.log('buffer encoding', await h.readFile('buffer').then(String, err));
  console.log('after refused encoding', await h.readFile('utf8'));
  await h.close();
  fs.writeFileSync('big', Buffer.alloc(1024 * 1024, 65));
  for (const own of [true, false]) {
    const b = await fs.promises.open('big');
    const ac = new AbortController();
    const p = own ? b.readFile({ signal: ac.signal }) : fs.promises.readFile(b, { signal: ac.signal });
    ac.abort();
    console.log('abort', own, await p.then((x) => x.length, (e) => e.name + '|' + e.code));
    console.log('left after abort', own, (await b.readFile()).length);
    await b.close();
  }
  for (const iterable of [false, true]) {
    const w = await fs.promises.open('w', 'w');
    const ac = new AbortController();
    const p = w.writeFile(iterable ? ['he', 'llo'] : Buffer.from('hello'), { signal: ac.signal });
    ac.abort();
    console.log('write abort', iterable, await p.then(() => 'ok', (e) => e.name), JSON.stringify(fs.readFileSync('w', 'latin1')));
    await w.close();
  }
  const g = await fs.promises.open('f', 'r+');
  await g.close();
  console.log('promises.readFile closed', await fs.promises.readFile(g).then(String, err));
  console.log('promises.writeFile closed', await fs.promises.writeFile(g, 'x').then(() => 'ok', err));
})();
`,
};

export default c;
