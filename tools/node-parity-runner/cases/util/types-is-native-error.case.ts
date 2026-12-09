import type { ParityCase } from '../../src/types.ts';

/**
 * `util.types.isNativeError` reads the error's internal slot, not its prototype: an object made
 * from `Error.prototype` is not one (write-file-atomic/pnpm, probe native-error.mjs), an error
 * whose prototype was dropped is, a Proxy over one is not.
 */
const c: ParityCase = {
  code: `
    const { types } = require('node:util');
    const log = (label, v) => console.log(label, types.isNativeError(v));
    log('Error', new Error('x'));
    log('TypeError', new TypeError('x'));
    log('AggregateError', new AggregateError([]));
    class Sub extends Error {}
    log('subclass', new Sub('x'));
    log('Object.create(Error.prototype)', Object.create(Error.prototype));
    log('Object.create(TypeError.prototype)', Object.create(TypeError.prototype));
    log('error-like object', { name: 'Error', message: 'x', stack: '' });
    log('prototype dropped', Object.setPrototypeOf(new Error('x'), null));
    log('proxy over Error', new Proxy(new Error('x'), {}));
    log('Error constructor', Error);
    log('null', null);
    try { require('node:fs').readFileSync('/no/such/file'); } catch (e) { log('fs error', e); }
  `,
};

export default c;
