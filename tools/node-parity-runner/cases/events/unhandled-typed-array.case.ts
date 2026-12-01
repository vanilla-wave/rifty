import type { ParityCase } from '../../src/types.ts';

/**
 * A value holding a Buffer, printed and emitted as an unhandled `'error'`
 * (`ERR_UNHANDLED_ERROR`'s message is `util.inspect`'s): Node's line at any length, its own extra
 * keys at and below the dense limit (2^16 elements). `INSPECT_MAX_BYTES` 4: Node's line fits one line.
 */
const c: ParityCase = {
  code: `
    const EventEmitter = require('node:events');
    const buffer = require('node:buffer');
    const util = require('node:util');
    const { Buffer } = buffer;
    buffer.INSPECT_MAX_BYTES = 4;
    const message = (value) => {
      try { new EventEmitter().emit('error', value); } catch (e) { return e.code + ' ' + e.message; }
    };
    for (const length of [0, 3, 2 ** 16 - 1, 2 ** 16, 2 ** 16 + 1, 16 << 20]) {
      const body = Buffer.alloc(length, 0x61);
      console.log(message({ code: 1, body }));
      console.log(message(body));
      console.log({ body });
      console.log([body]);
      console.log(new Map([['k', body]]));
      console.log(new Map([[body, 1]]));
      console.log(new Set([body]));
      console.log({ a: { b: body } });
      console.log(util.inspect(body), util.format('%s', 'x', body));
    }
    for (const length of [3, 2 ** 16 - 1, 2 ** 16]) {
      const body = Buffer.alloc(length, 0x61);
      body.foo = 1;
      body.bar = 'b';
      Object.defineProperty(body, 'hidden', { value: 1 });
      console.log({ body });
      console.log(message(body));
    }
    buffer.INSPECT_MAX_BYTES = 50;
  `,
};

export default c;
