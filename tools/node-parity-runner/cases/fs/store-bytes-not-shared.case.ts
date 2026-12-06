import type { ParityCase } from '../../src/types.ts';

/**
 * A file's bytes are its own: a copy, an `r+` stream's pending write, a written Buffer the caller
 * changes after, never reach another file or the store before the write lands. rifty's stores keep
 * `Buffer.from(string)` as given; their copies must not use `.slice()` (a Buffer's is a view, Node's).
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const read = (p) => fs.readFileSync(p, 'utf8');

    fs.writeFileSync('f.txt', 'hello');
    fs.copyFileSync('f.txt', 'g.txt');
    fs.cpSync('f.txt', 'h.txt');
    const ws = fs.createWriteStream('f.txt', { flags: 'r+' });
    ws.end('J', () => {
      console.log('copy', read('f.txt'), read('g.txt'), read('h.txt'));

      fs.writeFileSync('p.txt', 'hello');
      const pending = fs.createWriteStream('p.txt', { flags: 'r+' });
      pending.write('J');
      console.log('pending', read('p.txt'));
      pending.destroy();
      pending.on('close', () => {
        console.log('destroyed', read('p.txt'));

        const owned = Buffer.from('abc');
        fs.writeFileSync('b.txt', owned);
        owned[0] = 0x78;
        const back = fs.readFileSync('b.txt');
        back[1] = 0x79;
        console.log('owned', read('b.txt'), owned.toString(), back.toString());
      });
    });
  `,
};

export default c;
