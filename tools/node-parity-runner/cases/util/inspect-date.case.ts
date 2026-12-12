import type { ParityCase } from '../../src/types.ts';

// The first six values and depths match the Date rows of repl/inspect-rows.test.ts.
const c: ParityCase = {
  code: `
    const { inspect, format, formatWithOptions } = require('node:util');
    const keyed = v => Object.assign(v, { k: 1 });
    class MyDate extends Date {}
    class ClockDate extends Date {}
    Object.defineProperty(ClockDate.prototype, Symbol.toStringTag, { value: 'Clock' });
    class Sub extends ClockDate {}
    let reads = 0;
    const get = () => { reads++; return 42 };
    const accessors = Object.defineProperties(new Date(NaN), {
      constructor: { get }, getTime: { get }, toISOString: { get }, toString: { get },
      k: { enumerable: true, get }, [Symbol('g')]: { enumerable: true, get }
    });
    const circular = new Date(NaN);
    circular.self = circular;
    for (const v of [
      new Date(0), keyed(new Date(0)), new Date(NaN), keyed(new Date(NaN)),
      keyed(new MyDate(0)), Object.create(Date.prototype),
      new MyDate(0), new MyDate(NaN), keyed(new MyDate(NaN)),
      keyed(Object.create(Date.prototype)), new (class extends Date {})(0),
      Date.prototype, MyDate.prototype, new (class extends MyDate {})(0),
      Object.defineProperty(keyed(new MyDate(0)), Symbol.toStringTag, { value: 'Clock' }),
      Object.assign(new Date(0), { [Symbol.toStringTag]: 'Clock' }),
      new ClockDate(0), new Sub(0),
      Object.defineProperty(new ClockDate(0), Symbol.toStringTag, { value: 'X', enumerable: true }),
      Object.setPrototypeOf(keyed(new Date(0)), null),
      Object.assign(new Date(NaN), { [Symbol('s')]: 2 }),
      Object.assign(new Date(NaN), { [Symbol("q'\\n")]: 7 }),
      Object.assign(new Date(0), { 'a-b': 1, 3: 2, [Symbol('s')]: 3 }),
      Object.defineProperty(new Date(0), Symbol('hidden'), { get }),
      Object.defineProperty(new Date(NaN), '__proto__', { enumerable: true, value: 1 }),
      Object.assign(new Date(0), { constructor: Number }),
      Object.assign(new Date(NaN), { child: keyed(new MyDate(0)) }),
      accessors, circular
    ]) {
      console.log(inspect(v, { depth: -1 }));
      console.log(inspect({ v }, { depth: 0 }));
      console.log(inspect(v, { depth: 3 }));
      console.log(format(v));
      console.log(v);
    }
    console.log('default reads', reads);
    console.log(inspect(accessors, { getters: true }), reads);
    const nested = Object.assign(new Date(0), { child: keyed(new MyDate(NaN)) });
    console.log(formatWithOptions({ depth: 0 }, '%O', nested));
    console.log(format('%s', { nested }));
    console.log([new Date(NaN), keyed(new Date(0))]);
  `,
};

export default c;
