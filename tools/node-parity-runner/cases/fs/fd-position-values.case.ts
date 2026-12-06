import type { ParityCase } from '../../src/types.ts';

/**
 * Every position value, on every write and read entry. A write takes a safe integer >= 0 as the
 * position and anything else as the fd's offset; a read validates (ADR-0576).
 */
const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const values = [
      ['omitted'], ['undefined', undefined], ['null', null], ['NaN', NaN], ['Infinity', Infinity],
      ['-Infinity', -Infinity], ['-1', -1], ['-5', -5], ['-0', -0], ['0', 0], ['1', 1], ['8', 8],
      ['1.5', 1.5], ['-1.5', -1.5], ['2**53', 2 ** 53], ['-2**53', -(2 ** 53)], ['1n', 1n], ['-1n', -1n],
      ["'1'", '1'], ["''", ''], ['true', true], ['{}', {}], ['[]', []], ['Symbol', Symbol('s')],
    ];
    const data = Buffer.from('XY');
    const called = (f) => new Promise((resolve) => f((e, n) => resolve([e && e.code, n])));
    const entries = {
      'writeSync(view)': (fd, ...p) => fs.writeSync(fd, data, 0, 2, ...p),
      'writeSync(string)': (fd, ...p) => fs.writeSync(fd, 'XY', ...p),
      'writeSync(string, encoding)': (fd, ...p) => fs.writeSync(fd, '5859', p[0], 'hex'),
      'write(view)': (fd, ...p) => called((cb) => fs.write(fd, data, 0, 2, ...p, cb)),
      'write(view, options)': (fd, ...p) => called((cb) => fs.write(fd, data, p.length ? { position: p[0] } : {}, cb)),
      'write(string)': (fd, ...p) => called((cb) => fs.write(fd, 'XY', ...p, cb)),
      'write(string, encoding)': (fd, ...p) => called((cb) => fs.write(fd, '5859', p[0], 'hex', cb)),
      'readSync': (fd, ...p) => { const b = Buffer.alloc(2); return [fs.readSync(fd, b, 0, 2, ...p), b.toString('latin1')]; },
      'readSync(options)': (fd, ...p) => { const b = Buffer.alloc(2); return [fs.readSync(fd, b, p.length ? { position: p[0] } : {}), b.toString('latin1')]; },
      'read': (fd, ...p) => { const b = Buffer.alloc(2); return called((cb) => fs.read(fd, b, 0, 2, p[0], cb)).then((r) => [...r, b.toString('latin1')]); },
      'read(options)': (fd, ...p) => { const b = Buffer.alloc(2); return called((cb) => fs.read(fd, b, p.length ? { position: p[0] } : {}, cb)).then((r) => [...r, b.toString('latin1')]); },
    };
    (async () => {
      for (const [name, entry] of Object.entries(entries))
        for (const [label, ...value] of values) {
          fs.writeFileSync('f', 'abcdef');
          const fd = fs.openSync('f', 'r+');
          fs.readSync(fd, Buffer.alloc(3), 0, 3, null);
          let out;
          try { out = await entry(fd, ...value); } catch (e) { out = ['throws', e.name, e.code, e.message]; }
          const b = Buffer.alloc(9);
          const n = fs.readSync(fd, b, 0, 9, null);
          console.log(name, label, JSON.stringify(out), JSON.stringify(fs.readFileSync('f', 'latin1')), b.toString('latin1', 0, n));
          fs.closeSync(fd);
        }
      // writeAll (lib/internal/fs/streams.js) after a short write without \`start\`: undefined + n.
      fs.writeFileSync('f', '');
      const fd = fs.openSync('f', 'w');
      let pos;
      fs.write(fd, data, 0, 1, pos, (e, n) => {
        pos += n;
        fs.write(fd, data.slice(n), 0, 1, pos, (e2) => {
          console.log('writeAll', e2 && e2.code, fs.readFileSync('f', 'latin1'));
          fs.closeSync(fd);
        });
      });
    })();
  `,
};

export default c;
