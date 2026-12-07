import type { ParityCase } from '../../src/types.ts';

// Node validates `stdin`/`stdout`/`stderr` as int32 fd numbers (lib/wasi.js
// validateInt32(..., 0)); a callback is not a stdio option.
const c: ParityCase = {
  code: `
    const { WASI } = require('node:wasi');
    for (const name of ['stdin', 'stdout', 'stderr']) {
      for (const value of [() => {}, '1', null, true, -1, 1.5, NaN, 2 ** 31]) {
        try {
          new WASI({ version: 'preview1', [name]: value });
          console.log(name, 'constructed');
        } catch (error) {
          console.log(name, error.code, error.name, error.message);
        }
      }
    }
  `,
};

export default c;
