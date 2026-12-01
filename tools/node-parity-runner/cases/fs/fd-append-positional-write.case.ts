import type { ParityCase } from '../../src/types.ts';

/**
 * An `O_APPEND` fd (Linux): the data goes to the end whatever the position; a write at a position
 * leaves the fd's offset, one without moves it to the end.
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const read = (fd, n) => {
      const b = Buffer.alloc(n);
      return b.toString('latin1', 0, fs.readSync(fd, b, 0, n, null));
    };
    for (const position of [undefined, null, -1, NaN, 0, 1, 3, 4, 50]) {
      fs.writeFileSync('f', 'abcd');
      const fd = fs.openSync('f', 'a+');
      const out = [read(fd, 2), fs.writeSync(fd, Buffer.from('XY'), 0, 2, position), fs.readFileSync('f', 'latin1'), read(fd, 3)];
      out.push(fs.writeSync(fd, 'Z', position), fs.readFileSync('f', 'latin1'), read(fd, 9));
      console.log(String(position), JSON.stringify(out));
      fs.closeSync(fd);
    }
    fs.writeFileSync('f', 'abcd');
    const fd = fs.openSync('f', 'a+');
    read(fd, 1);
    fs.write(fd, Buffer.from('X'), 0, 1, 0, (e, n) => {
      console.log('callback', e && e.code, n, fs.readFileSync('f', 'latin1'), read(fd, 2));
      fs.write(fd, 'Y', 0, (e2, n2) => {
        console.log('callback string', e2 && e2.code, n2, fs.readFileSync('f', 'latin1'), read(fd, 9));
        fs.closeSync(fd);
      });
    });
  `,
};

export default c;
