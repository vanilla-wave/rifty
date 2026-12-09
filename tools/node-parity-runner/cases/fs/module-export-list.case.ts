import type { ParityCase } from '../../src/types.ts';

/**
 * `node:fs` / `node:fs/promises` surface = Node's: every own name, its descriptor shape and value type, both
 * namespaces' ESM named exports. A name Node adds or drops on a bump, or rifty adds or loses, reds here. Accessors
 * are described, not read (`F_OK`… warn on read).
 */
const c: ParityCase = {
  kind: 'esm',
  code: `
    import fs from 'node:fs';
    import * as fsNs from 'node:fs';
    import * as promisesNs from 'node:fs/promises';
    const shape = (o) => Object.getOwnPropertyNames(o).sort().map((k) => {
      const d = Object.getOwnPropertyDescriptor(o, k);
      const flags = (d.enumerable ? 'e' : '-') + (d.configurable ? 'c' : '-');
      return 'get' in d ? k + ':accessor:' + flags + (d.set ? ':set' : '')
        : k + ':' + typeof d.value + ':' + flags + (d.writable ? 'w' : '-');
    }).join(' ');
    console.log('fs', shape(fs));
    console.log('fs.promises', shape(fs.promises));
    console.log('symbols', Object.getOwnPropertySymbols(fs).length, Object.getOwnPropertySymbols(fs.promises).length);
    console.log('esm fs', Object.keys(fsNs).sort().join(' '));
    console.log('esm fs/promises', Object.keys(promisesNs).sort().join(' '));
    const undefinedValues = (o) => Object.keys(o).filter((k) => !Object.getOwnPropertyDescriptor(o, k).get && o[k] === undefined);
    console.log('undefined', undefinedValues(fs).join(' '), '|', undefinedValues(fs.promises).join(' '));
  `,
};

export default c;
