import type { ParityCase } from '../../src/types.ts';

/** `node:path/win32` as an ES module: default, named binding and namespace, `import()`. */
const c: ParityCase = {
  kind: 'esm',
  code: `
    import win32, { join, sep } from 'node:path/win32';
    import * as ns from 'path/win32';
    import path from 'node:path';
    const dynamic = await import('node:path/win32');
    console.log(JSON.stringify([
      win32 === path.win32,
      ns.default === path.win32,
      dynamic.default === path.win32,
      join('a', 'b'),
      sep,
      typeof ns.resolve,
    ]));
  `,
  expected: '[true,true,true,"a\\\\b","\\\\","function"]\n',
};

export default c;
