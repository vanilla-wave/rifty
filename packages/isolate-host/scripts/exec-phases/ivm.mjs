// `isolated-vm` as `dist/child.js` sees it under the phase probe (`worker.mjs`): the real module,
// its Isolate subclassed and its contexts, scripts and references behind proxies that time the
// calls of a run — isolate + context, compile, the bundle's boot, restore, the guest's run, capture —
// with the isolate's own CPU and wall time over each. Every native call gets the real object.
import { createRequire } from 'node:module';

const real = createRequire(import.meta.url)('isolated-vm');
const emit = (...a) => globalThis.__riftyPhaseEmit(...a);
const now = () => Number(process.hrtime.bigint()) / 1e6;
const ms = (ns) => Number(ns) / 1e6;
const TIMED = new Set(['restore', 'runFile', 'run', 'snapshot']);
const unwrap = new WeakMap();
const callOf = new WeakMap();

/** `p` of `target` as the product sees it, bound to the real object. */
const plain = (target, p) => {
  const v = Reflect.get(target, p, target);
  return typeof v === 'function' ? v.bind(target) : v;
};
const proxy = (target, get) => {
  const p = new Proxy(target, { get: (t, key) => get(t, key) ?? plain(t, key) });
  unwrap.set(p, target);
  return p;
};

/** `fn`'s span on the isolate's clock: the isolate's CPU and wall time over it. */
async function span(iso, ev, fn, extra) {
  const call = callOf.get(iso);
  const cpu0 = iso.cpuTime;
  const wall0 = iso.wallTime;
  const t0 = now();
  try {
    return await fn();
  } finally {
    const done = !iso.isDisposed;
    emit(call, ev, {
      t0,
      ...(done ? { cpu: ms(iso.cpuTime - cpu0), wall: ms(iso.wallTime - wall0) } : {}),
      ...extra,
    });
  }
}

function reference(ref, iso, name) {
  return proxy(ref, (t, key) => {
    if (key === 'get')
      return async (k, options) => {
        const value = await t.get(k, options);
        return options?.reference === true ? reference(value, iso, k) : value;
      };
    if (key === 'apply' && TIMED.has(name))
      return (...args) => {
        // The base64 decode of this run's state ran just before its restore, on the same thread.
        const decode = name === 'restore' ? globalThis.__riftyPhaseDecode : undefined;
        globalThis.__riftyPhaseDecode = undefined;
        if (decode !== undefined) emit(callOf.get(iso), 'b64', decode);
        return span(iso, name, () => t.apply(...args));
      };
    return undefined;
  });
}

class Isolate extends real.Isolate {
  constructor(options) {
    const t0 = now();
    super(options);
    callOf.set(this, globalThis.__riftyPhaseCall);
    emit(globalThis.__riftyPhaseCall, 'iso', { t0 });
  }
  async createContext(options) {
    const context = await span(this, 'ctx', () => super.createContext(options));
    return proxy(context, (t, key) =>
      key === 'global' ? reference(t.global, this, 'jail') : undefined,
    );
  }
  async compileScript(code, options) {
    const script = await span(this, 'compile', () => super.compileScript(code, options));
    return proxy(script, (t, key) =>
      key === 'run'
        ? (context, o) => span(this, 'boot', () => t.run(unwrap.get(context) ?? context, o))
        : undefined,
    );
  }
}

export default new Proxy(real, { get: (t, key) => (key === 'Isolate' ? Isolate : t[key]) });
