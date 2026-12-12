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
