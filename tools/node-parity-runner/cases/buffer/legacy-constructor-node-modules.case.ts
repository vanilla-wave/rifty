import type { ParityCase } from '../../src/types.ts';

/**
 * The legacy constructor called from a package (archiver-utils 2.1.0's `new Buffer(source)` shape):
 * the bytes, and no DEP0005 — Node warns only for a caller outside `node_modules`. The user-code
 * caller (Node warns, rifty does not) is a declared gap, pinned in the isolate lane
 * (`packages/isolate-host/tests/buffer-legacy.test.ts`).
 */
const c: ParityCase = {
  setup: {
    files: {
      'node_modules/legacy-utils/package.json': '{"main":"index.js"}',
      // `require('buffer')`: the in-process runner's global Buffer is the host Node's.
      'node_modules/legacy-utils/index.js': `
        const { Buffer } = require('buffer');
        exports.toBuffer = (source) => (Buffer.isBuffer(source) ? source : new Buffer(source));
        exports.call = (source, enc) => Buffer(source, enc);
        exports.size = (n) => new Buffer(n);
      `,
    },
  },
  code: `
    process.on('warning', (w) => console.log('warning', w.name, w.code));
    const utils = require('legacy-utils');
    console.log(utils.toBuffer('hello-archiver').toString(), utils.call('6162', 'hex').toString(),
      utils.size(2).length, utils.toBuffer([1, 2]).length);
    setImmediate(() => console.log('done'));
  `,
};

export default c;
