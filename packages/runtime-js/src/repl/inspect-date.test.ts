import { inspect as nodeInspect } from 'node:util';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { inspect } from './inspect.ts';

it('recognizes the Date slot across realms, without reading the receiver’s methods', () => {
  const dates = runInNewContext(`
    class D extends Date {
      get getTime() { throw Error('getTime'); }
      get toISOString() { throw Error('toISOString'); }
      get toString() { throw Error('toString'); }
    }
    [new Date(0), new D(0), Object.assign(new D(NaN), { a: 2 })]
  `) as Date[];
  for (const date of dates) {
    for (const depth of [-1, 0, 3]) {
      expect(inspect(date, { depth })).toBe(nodeInspect(date, { depth }));
    }
  }
});
