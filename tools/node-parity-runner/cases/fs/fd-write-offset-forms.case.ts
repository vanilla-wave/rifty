import type { ParityCase } from '../../src/types.ts';

/**
 * A view write's third argument: an object — `null` included — is the options form, and the
 * arguments after it are not read; `undefined` is offset 0.
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const data = Buffer.from('XYZ');
    const forms = {
      'writeSync null offset': (fd) => fs.writeSync(fd, data, null, 1, 0),
      'writeSync undefined offset': (fd) => fs.writeSync(fd, data, undefined, 1, 0),
      'writeSync {}': (fd) => fs.writeSync(fd, data, {}),
      'writeSync { position }': (fd) => fs.writeSync(fd, data, { position: 1 }),
      'writeSync { offset, length, position }': (fd) => fs.writeSync(fd, data, { offset: 1, length: 1, position: 0 }),
      'writeSync { position: undefined }': (fd) => fs.writeSync(fd, data, { position: undefined }, 1, 0),
      'writeSync [] options': (fd) => fs.writeSync(fd, data, [], 1, 0),
      'write null offset': (fd) => new Promise((r) => fs.write(fd, data, null, null, 3, (e, n) => r(e ? e.code : n))),
      'write null offset, length': (fd) => new Promise((r) => fs.write(fd, data, null, 1, 0, (e, n) => r(e ? e.code : n))),
      'write { position }': (fd) => new Promise((r) => fs.write(fd, data, { position: 2 }, (e, n) => r(e ? e.code : n))),
    };
    (async () => {
      for (const [label, write] of Object.entries(forms)) {
        fs.writeFileSync('f', 'abcdef');
        const fd = fs.openSync('f', 'r+');
        fs.readSync(fd, Buffer.alloc(2), 0, 2, null);
        let n;
        try { n = await write(fd); } catch (e) { n = e.code || e.name; }
        console.log(label, n, fs.readFileSync('f', 'latin1'));
        fs.closeSync(fd);
      }
    })();
  `,
};

export default c;
