import * as vm from 'node:vm';
import { beforeAll, expect, it } from 'vitest';
import { Membrane } from './membrane.ts';
import { quickjsEngine } from './quickjs-engine.ts';
import { ensureVmEngineReady, getQuickJsModuleSync } from './quickjs-loader.ts';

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

it('does not serialize guest-created receiver data during disposal', () => {
  const source = `
    resource.extra = { get unrelated() { return hit() } };
    resource.nested = [{ get unrelated() { return hit() } }];
    resource.json = { toJSON() { hit(); return null } };
    resource.nil = null;
    resource[Symbol.dispose]();
    JSON.stringify([readCount(), resource.count, resource.json !== null, resource.nil === null])
  `;
  for (const engine of ['node', 'quickjs']) {
    const resource = {
      count: 0,
      [Symbol.dispose]() {
        ++this.count;
      },
    };
    let reads = 0;
    const context = { resource, hit: () => ++reads, readCount: () => reads };
    try {
      const result =
        engine === 'node'
          ? vm.runInNewContext(source, context)
          : quickjsEngine.runInContext(source, context);
      expect(result).toBe('[0,1,true,true]');
      expect(reads).toBe(0);
      expect(typeof Reflect.get(resource, 'json')).toBe('object');
      expect(Reflect.get(resource, 'json')).not.toBeNull();
      expect(Reflect.get(resource, 'nil')).toBeNull();
    } finally {
      if (engine === 'quickjs') quickjsEngine.disposeContext(context);
    }
  }
});

it('propagates a throwing method name and recovers on both slot refresh and defineProperty', () => {
  const ctx = getQuickJsModuleSync().newContext();
  const membrane = new Membrane(ctx);
  const failure = new Error('method name');
  const method = Object.defineProperty(() => 17, 'name', {
    get() {
      throw failure;
    },
  });
  const resource: { [Symbol.dispose]?: () => number } = {};
  const guest = ctx.unwrapResult(ctx.evalCode('({})'));
  const wrapper = membrane.wrapGuestToHost(guest) as object;
  try {
    membrane.marshalHostToGuest(resource).dispose();
    resource[Symbol.dispose] = method;
    for (const install of [
      () => membrane.marshalHostToGuest(resource).dispose(),
      () => Object.defineProperty(wrapper, Symbol.dispose, { value: method }),
    ]) {
      let thrown: unknown;
      try {
        install();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(failure);
    }
    const working = () => 23;
    resource[Symbol.dispose] = working;
    membrane.reseedContext({ resource, wrapper });
    Object.defineProperty(wrapper, Symbol.dispose, { value: working });
    const result = ctx.unwrapResult(
      ctx.evalCode('resource[Symbol.dispose]() + wrapper[Symbol.dispose]()'),
    );
    try {
      expect(ctx.getNumber(result)).toBe(46);
    } finally {
      result.dispose();
    }
  } finally {
    guest.dispose();
    membrane.lifetime.releaseWrapper(wrapper);
    membrane.lifetime.markPending();
  }
  expect(membrane.lifetime.disposed).toBe(true);
});

for (const key of [Symbol.dispose, Symbol.asyncDispose]) {
  it.each(['delete', 'null', 'keep', 'add'])(
    `preserves aliases and host writes alongside ${String(key)} %s`,
    (change) => {
      const resource: { count: number; [key: symbol]: unknown } = { count: 1 };
      const method = () => 7;
      if (change !== 'add') resource[key] = method;
      const context = { resource, alias: resource, key };
      const run = (src: string) => quickjsEngine.runInContext(src, context);
      try {
        expect(run('const original = alias; resource.count')).toBe(1);
        resource.count = 10;
        if (change === 'delete') Reflect.deleteProperty(resource, key);
        if (change === 'null') resource[key] = null;
        if (change === 'add') resource[key] = method;
        const count = run('original === resource && alias === resource && original.count');
        expect([count, resource.count]).toEqual([10, 10]);
        expect(run('alias[key]')).toBe(resource[key]);
      } finally {
        quickjsEngine.disposeContext(context);
      }
    },
  );
}

it.each([
  '{ get [Symbol.toStringTag]() { hit(); return "Object" } }',
  'Object.defineProperty([], 0, { get() { hit(); return 1 } })',
])('reuses the same wrapper without repeating first exposure reads for %s', (expression) => {
  for (const engine of ['node', 'quickjs']) {
    let reads = 0;
    const values: unknown[] = [];
    const resource = {
      extra: undefined as unknown,
      [Symbol.dispose]() {
        values.push(this.extra);
      },
    };
    const context = { resource, hit: () => ++reads, readCount: () => reads };
    const source = `
      resource.extra = ${expression};
      resource[Symbol.dispose]();
      resource[Symbol.dispose]();
      readCount()
    `;
    try {
      const atReturn =
        engine === 'node'
          ? vm.runInNewContext(source, context)
          : quickjsEngine.runInContext(source, context);
      expect(values).toHaveLength(2);
      expect(values[0] === values[1] && values[1] === resource.extra).toBe(true);
      // QuickJS materializes the wrapper at first exposure (vm-membrane-guest-accessor-reads).
      expect([atReturn, reads]).toEqual(engine === 'node' ? [0, 0] : [1, 1]);
    } finally {
      if (engine === 'quickjs') quickjsEngine.disposeContext(context);
    }
  }
});
