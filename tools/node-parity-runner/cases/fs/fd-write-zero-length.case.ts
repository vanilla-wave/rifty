import type { ParityCase } from '../../src/types.ts';

/** A zero-length fd write changes nothing: not the size, not the fd's offset, not the mtime. */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const rest = (fd) => {
      const b = Buffer.alloc(16);
      return b.toString('latin1', 0, fs.readSync(fd, b, 0, 16, null));
    };
    const show = (label, fn) => {
      try { console.log(label, fn()); } catch (e) { console.log(label, 'throws', e.code, e.syscall); }
    };
    for (const flags of ['r+', 'w+', 'a+', 'r'])
      for (const position of [null, 0, 2, 10]) {
        fs.writeFileSync('f', 'abcd');
        fs.utimesSync('f', 1000, 1000);
        const fd = fs.openSync('f', flags);
        if (flags !== 'w+') fs.readSync(fd, Buffer.alloc(2), 0, 2, null);
        const label = flags + ' ' + position;
        show(label + ' buffer', () => fs.writeSync(fd, Buffer.alloc(0), 0, 0, position));
        show(label + ' slice', () => fs.writeSync(fd, Buffer.from('XY'), 1, 0, position));
        show(label + ' string', () => fs.writeSync(fd, '', position));
        const st = fs.statSync('f');
        console.log(label, st.size, flags === 'w+' || st.mtimeMs === 1000000, JSON.stringify(rest(fd)));
        fs.closeSync(fd);
      }
    show('closed', () => fs.writeSync(99, Buffer.alloc(0), 0, 0, 10));
    show('gap', () => {
      const fd = fs.openSync('f', 'r+');
      fs.writeSync(fd, 'Z', 6);
      fs.closeSync(fd);
      return JSON.stringify(fs.readFileSync('f', 'latin1'));
    });

    const fd = fs.openSync('f', 'r+');
    const size = fs.fstatSync(fd).size;
    fs.write(fd, Buffer.alloc(0), 0, 0, 100, (e, n) => {
      console.log('callback', e && e.code, n, fs.fstatSync(fd).size === size);
      fs.write(fd, '', 100, (e2, n2) => {
        console.log('callback string', e2 && e2.code, n2, fs.fstatSync(fd).size === size);
        fs.closeSync(fd);
      });
    });
  `,
};

export default c;
