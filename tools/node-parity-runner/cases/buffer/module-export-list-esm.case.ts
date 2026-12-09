import type { ParityCase } from '../../src/types.ts';

/**
 * `node:buffer` as an ES module: its named exports (Node's set; their order is the loader's declared
 * row `backlog/runtime-js/builtin-esm-namespace-key-order`), the default = the CommonJS module.
 */
const c: ParityCase = {
  kind: 'esm',
  code: `
    import * as ns from 'node:buffer';
    import * as bare from 'buffer';
    import def, { Buffer, constants, kMaxLength, kStringMaxLength, transcode, INSPECT_MAX_BYTES, SlowBuffer } from 'node:buffer';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const names = Object.keys(ns).sort();
    console.log(names.join(','));
    console.log(names.map((k) => k + ':' + typeof ns[k]).join(' '));
    console.log(Object.keys(bare).sort().join(',') === names.join(','));
    console.log(def === require('node:buffer'), constants === def.constants, JSON.stringify(constants));
    console.log(kMaxLength, kStringMaxLength, typeof transcode, INSPECT_MAX_BYTES, typeof SlowBuffer);
    console.log(transcode(Buffer.from('€'), 'utf8', 'ucs2').toString('hex'));
  `,
};

export default c;
