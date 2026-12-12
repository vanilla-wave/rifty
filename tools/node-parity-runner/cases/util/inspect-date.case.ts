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
    let tags = 0;
    const tag = Symbol.toStringTag;
    class Tagged extends Date {
      get [tag]() { tags++; return this === Tagged.prototype ? 'wrong' : 'Fancy' }
    }
    const enumerable = Object.defineProperty(new Date(NaN), tag, {
      enumerable: true, get() { tags++; return 'Own' }
    });
    const cycle = new Tagged(NaN);
    cycle.self = cycle;
    for (const v of [
      keyed(new Tagged(NaN)), cycle, enumerable,
      Object.defineProperty(new Date(0), tag, { get() { tags++; throw Error('tag') } }),
      Object.defineProperty(new Date(0), tag, { get() { tags++; return 12 } })
    ]) {
      console.log(inspect(v, { depth: -1 }), tags);
      console.log(inspect({ v }, { depth: 0 }), tags);
      console.log(inspect(v, { depth: 3 }), tags);
    }
    console.log(inspect(enumerable, { getters: true }), tags);
    const mutating = Object.defineProperty(keyed(new Date(0)), tag, {
      get() { tags++; delete this.k; this.added = 2; return 'New' }
    });
    console.log(inspect(mutating), tags);
    let checks = 0;
    Object.defineProperty(Date, Symbol.hasInstance, {
      configurable: true, get() { checks++; return () => true }
    });
    try {
      console.log(inspect([1]), inspect(Object.create(Date.prototype)), checks);
    } finally {
      delete Date[Symbol.hasInstance];
    }
    class D extends Date {}
    for (const answer of [false, 'throw', true]) {
      const calls = [];
      let current;
      Object.defineProperty(Date, Symbol.hasInstance, {
        configurable: true, value(v) {
          calls.push(this.name, v === current);
          if (answer === 'throw') throw Error('instance');
          return answer;
        }
      });
      try {
        for (current of [[1], new Date(0), Object.create(Date.prototype),
          new D(0), Object.create(D.prototype), Date.prototype]) {
          console.log(inspect(current), calls.join(','));
          calls.length = 0;
        }
      } finally {
        delete Date[Symbol.hasInstance];
      }
    }
    D.prototype.constructor = Array;
    console.log(inspect(new D(0)));
    console.log(inspect(Object.assign(new MyDate(0), { constructor: Date })));
    let names = 0;
    class Named extends Date { static get name() { names++; return 'NamedDate' } }
    console.log(inspect(new Named(0)), names);
    console.log(inspect(Object.defineProperty(Object.setPrototypeOf(new Date(0), Object.prototype),
      tag, { value: 'Clock' })));
    const symbolDate = Object.assign(new Date(NaN), { [Symbol('s')]: 1 });
    const hidden = Object.defineProperty(new Date(0), Symbol('hidden'), { value: 1 });
    const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
    const fail = () => { throw Error('array method') };
    for (const v of [new Date(0), keyed(new Date(NaN)), symbolDate, hidden]) {
      for (const mode of ['count', 'throw', 'methods']) {
        let speciesReads = 0, output;
        const { filter, map, join } = Array.prototype;
        try {
          Object.defineProperty(Array, Symbol.species, {
            configurable: true, get() {
              speciesReads++;
              if (mode === 'throw') throw Error('species');
              return Array;
            }
          });
          if (mode === 'methods') {
            Array.prototype.filter = Array.prototype.map = Array.prototype.join = fail;
          }
          output = inspect(v);
        } catch (error) {
          output = 'threw ' + error.message;
        } finally {
          Object.assign(Array.prototype, { filter, map, join });
          Object.defineProperty(Array, Symbol.species, species);
        }
        console.log(mode, output, speciesReads);
      }
    }
    const pair = Object.assign(new Date(0), { [Symbol('first')]: 1, [Symbol('second')]: 2 });
    for (const mode of ['changing', 'throw', 'fixed']) {
      let lengths = 0, output;
      function Species() {
        return { get length() {
          lengths++;
          if (lengths === 1) return 2;
          if (mode === 'throw') throw Error('length');
          return mode === 'changing' ? 1 : 2;
        } };
      }
      try {
        Object.defineProperty(Array, Symbol.species, { configurable: true, value: Species });
        output = inspect(pair);
      } catch (error) {
        output = 'threw ' + error.message;
      } finally {
        Object.defineProperty(Array, Symbol.species, species);
      }
      console.log(mode, output, lengths);
    }
    let objectChecks = 0, protoText;
    Object.defineProperty(Object, Symbol.hasInstance, {
      configurable: true, value() { objectChecks++; return false }
    });
    try {
      protoText = inspect(Date.prototype);
    } finally {
      delete Object[Symbol.hasInstance];
    }
    console.log(protoText, objectChecks);
    const bare = Object.defineProperty(Object.setPrototypeOf(keyed(new Date(0)), null), tag, {
      get() { tags++; return 'Date' }
    });
    console.log(inspect(bare, { depth: -1 }), tags);
    console.log(inspect(bare), tags);
    console.log(inspect(Object.assign(new Date(0), { [Symbol('\\ud800A\\udc00👋')]: 1 })));
    const parent = Object.getPrototypeOf(Date.prototype);
    try {
      Object.setPrototypeOf(Date.prototype, null);
      protoText = inspect(Date.prototype);
    } finally {
      Object.setPrototypeOf(Date.prototype, parent);
    }
    console.log(protoText);
    const nested = Object.assign(new Date(0), { child: keyed(new MyDate(NaN)) });
    console.log(formatWithOptions({ depth: 0 }, '%O', nested));
    console.log(format('%s', { nested }));
    console.log([new Date(NaN), keyed(new Date(0))]);
  `,
};

export default c;
