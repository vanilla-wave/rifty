import * as vm from 'node:vm';
import { beforeAll, expect, it } from 'vitest';
import { quickjsEngine } from './quickjs-engine.ts';
import { ensureVmEngineReady } from './quickjs-loader.ts';

beforeAll(async () => {
  await ensureVmEngineReady();
});

it('shares native disposal symbols across contexts and repeated script runs, as node:vm does', () => {
  for (const name of ['dispose', 'asyncDispose'] as const) {
    const key = Symbol[name];
    const source = `Symbol.${name}`;
    const descriptor = `JSON.stringify(Object.getOwnPropertyDescriptor(Symbol, "${name}"))`;
    const script = quickjsEngine.compile(source);
    for (let i = 0; i < 2; i++) {
      const context = { key };
      quickjsEngine.initContext(context);
      try {
        expect(quickjsEngine.runCompiled(script, context)).toBe(vm.runInNewContext(source));
        expect(quickjsEngine.runInContext(descriptor, context)).toBe(
          vm.runInNewContext(descriptor),
        );
        expect(quickjsEngine.runInContext(`Symbol.keyFor(${source})`, context)).toBeUndefined();
        expect(quickjsEngine.runInContext(`${source} === key`, context)).toBe(true);
        expect(quickjsEngine.runCompiled(script, context)).toBe(key);
      } finally {
        quickjsEngine.disposeContext(context);
      }
    }
  }
});

it('carries a disposable own key through the existing inbound symbol identity cache', () => {
  const key = Symbol.dispose;
  let calls = 0;
  const context = { key, resource: { [key]: () => ++calls } };
  try {
    for (let i = 1; i <= 2; i++) {
      expect(quickjsEngine.runInContext('typeof resource[key]', context)).toBe('function');
      expect(quickjsEngine.runInContext('resource[key]()', context)).toBe(i);
      expect(quickjsEngine.runInContext('Object.getOwnPropertySymbols(resource)[0]', context)).toBe(
        key,
      );
    }
  } finally {
    quickjsEngine.disposeContext(context);
  }
});

it('does not evaluate accessors or walk self references on symbol keys while seeding', () => {
  const resource = {
    get [Symbol.dispose]() {
      throw new Error('eager disposer');
    },
    get [Symbol('unrelated')]() {
      throw new Error('unrelated getter');
    },
  };
  Object.assign(resource, { [Symbol.asyncDispose]: resource, [Symbol('cycle')]: resource });
  const context = { resource };
  try {
    expect(quickjsEngine.runInContext('typeof resource', context)).toBe('object');
  } finally {
    quickjsEngine.disposeContext(context);
  }
});

it('preserves disposal method identity, dynamic receivers and writes, including on throw', () => {
  function observe(native: boolean) {
    let reads = 0;
    const receivers: string[] = [];
    function dispose(this: { count: number } | undefined, fail = false) {
      receivers.push(
        this === left ? 'left' : this === right ? 'right' : this === other ? 'other' : 'detached',
      );
      if (!this) return;
      this.count++;
      if (fail) throw new Error('after write');
    }
    const left = { count: 0, [Symbol.dispose]: dispose };
    Object.defineProperty(left, 'unrelated', {
      enumerable: true,
      get() {
        return ++reads;
      },
      set(_value: number) {},
    });
    const right = { count: 1, [Symbol.asyncDispose]: dispose };
    const other = { count: 2 };
    const context = { dispose, left, right, other };
    if (native) vm.createContext(context);
    const run = (src: string) =>
      native ? vm.runInContext(src, context) : quickjsEngine.runInContext(src, context);
    try {
      const first = run(`(() => {
        const fn = left[Symbol.dispose];
        const same = fn === dispose && fn === right[Symbol.asyncDispose];
        fn();
        left.count = 8;
        left[Symbol.dispose]();
        right[Symbol.asyncDispose]();
        fn.call(other);
        return JSON.stringify([same, left.count, right.count, other.count]);
      })()`);
      const thrown = run('try { left[Symbol.dispose](true) } catch (e) { e.message }');
      const repeated = run('left[Symbol.dispose](); left.count');
      return {
        first,
        thrown,
        repeated,
        receivers,
        counts: [left.count, right.count, other.count],
        reads,
      };
    } finally {
      if (!native) quickjsEngine.disposeContext(context);
    }
  }
  const expected = observe(true);
  expect(expected.reads).toBe(0);
  // The existing string seed reads an enumerable getter once. Disposal adds no reads.
  expect(observe(false)).toEqual({ ...expected, reads: 1 });
});

it('refreshes removed and replaced own disposal methods without traversing accessors', () => {
  const resource: Record<symbol, unknown> = { [Symbol.dispose]: () => 'old' };
  const context = { resource };
  const run = (src: string) => quickjsEngine.runInContext(src, context);
  try {
    expect(run('resource[Symbol.dispose]()')).toBe('old');
    resource[Symbol.dispose] = null;
    expect(run('resource[Symbol.dispose]')).toBeNull();
    resource[Symbol.dispose] = () => 'new';
    expect(run('resource[Symbol.dispose]()')).toBe('new');
    Reflect.deleteProperty(resource, Symbol.dispose);
    expect(run('Object.hasOwn(resource, Symbol.dispose)')).toBe(false);
    resource[Symbol.dispose] = () => 1;
    expect(run('resource[Symbol.dispose]()')).toBe(1);
    Object.defineProperty(resource, Symbol.dispose, {
      get() {
        throw new Error('eager accessor');
      },
    });
    expect(run('typeof resource[Symbol.dispose]')).toBe('undefined');
  } finally {
    quickjsEngine.disposeContext(context);
  }
});

it.each([new Date(0), /a/, new Uint8Array(1)])(
  'keeps exotic seeds unchanged on repeat (%s)',
  (object) => {
    const context = { object: Object.assign(object, { [Symbol.dispose]: () => 1 }) };
    try {
      for (let i = 0; i < 2; i++) {
        expect(quickjsEngine.runInContext('typeof object[Symbol.dispose]', context)).toBe(
          'undefined',
        );
      }
    } finally {
      quickjsEngine.disposeContext(context);
    }
  },
);

it('keeps direct deletes on both sides of the call through the final sweep', () => {
  const resource = {
    open: true,
    pending: true,
    [Symbol.dispose]() {
      Reflect.deleteProperty(this, 'open');
      return Object.hasOwn(this, 'pending');
    },
  };
  const context = { resource };
  try {
    const observed = quickjsEngine.runInContext(
      "delete resource.pending; JSON.stringify([resource[Symbol.dispose](), Object.hasOwn(resource, 'open')])",
      context,
    );
    expect({ observed, keys: Object.keys(resource) }).toEqual({
      observed: '[false,false]',
      keys: [],
    });
  } finally {
    quickjsEngine.disposeContext(context);
  }
});

it('reads new host counts between runs and still applies guest writes before the call', () => {
  const resource = {
    count: 1,
    [Symbol.dispose]() {
      return ++this.count;
    },
  };
  const context = { resource };
  try {
    expect(quickjsEngine.runInContext('resource[Symbol.dispose]()', context)).toBe(2);
    resource.count = 10;
    expect(quickjsEngine.runInContext('resource[Symbol.dispose]()', context)).toBe(11);
    resource.count = 20;
    expect(
      quickjsEngine.runInContext('resource.count += 5; resource[Symbol.dispose]()', context),
    ).toBe(26);
    expect(resource.count).toBe(26);
  } finally {
    quickjsEngine.disposeContext(context);
  }
});

it('keeps guest additions and writes through same-run re-exposure without rereading nested data', () => {
  let reads = 0;
  const nested = Object.defineProperty({}, 'unrelated', {
    enumerable: true,
    get() {
      return ++reads;
    },
    set(_value: number) {},
  });
  const resource = {
    count: 0,
    nested,
    added: undefined as number | undefined,
    [Symbol.dispose]() {
      this.count += this.added ?? 0;
    },
  };
  Reflect.deleteProperty(resource, 'added');
  const context = { resource, expose: () => resource };
  try {
    const result = quickjsEngine.runInContext(
      `
      resource.added = 3;
      resource.count = 5;
      expose()[Symbol.dispose]();
      JSON.stringify([resource.count, resource.added, expose() === resource])`,
      context,
    );
    expect({ result, count: resource.count, added: resource.added, reads }).toEqual({
      result: '[8,3,true]',
      count: 8,
      added: 3,
      reads: 1,
    });
  } finally {
    quickjsEngine.disposeContext(context);
  }
});
