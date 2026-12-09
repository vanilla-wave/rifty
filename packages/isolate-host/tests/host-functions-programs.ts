/**
 * Guest programs of the host-functions carrier (`host-functions-acceptance.test.ts`) whose answer
 * is live Node's, stood in host module (`fixtures/host-functions/standin.cjs`). Each answer here
 * was the same in 20 quiet and 20 loaded Node runs before it was pinned (`scripts/host-functions-node-stability.mjs`).
 */
/** Programs whose Node answer is stable (20 quiet + 20 loaded runs before pinning). */
export const ORDER: Readonly<Record<string, { code: string; stdout: string; exitCode: number }>> = {
  "never synchronous: after the calling turn's ticks and microtasks": {
    code: `const host = require('rifty:host'); const log = [];
host.echo(1).then(() => log.push('settled'));
process.nextTick(() => log.push('tick'));
Promise.resolve().then(() => log.push('micro'));
log.push('sync');
process.on('exit', () => console.log(log.join(' ')));`,
    stdout: 'sync tick micro settled\n',
    exitCode: 0,
  },
  "a turn of its own: each settlement's microtasks and ticks before the next settlement": {
    code: `const host = require('rifty:host'); const log = [];
const one = (n) => host.echo(n).then(() => { log.push('s' + n); Promise.resolve().then(() => log.push('m' + n)); process.nextTick(() => log.push('t' + n)); });
Promise.all([one(1), one(2), one(3)]).then(() => {
  const groups = [];
  for (let i = 0; i < log.length; i += 3) {
    const g = log.slice(i, i + 3);
    groups.push(g.map((x) => x[0]).sort().join('') + new Set(g.map((x) => x[1])).size);
  }
  console.log(groups.join(' '), log.length);
});`,
    stdout: 'mst1 mst1 mst1 9\n',
    exitCode: 0,
  },
  'a call from a timer, an immediate and an fs callback settles after their ticks and microtasks': {
    code: `const host = require('rifty:host'); const fs = require('fs'); const log = [];
const at = (where) => {
  host.echo(where).then((v) => log.push(v + ':settled'));
  process.nextTick(() => log.push(where + ':tick'));
  Promise.resolve().then(() => log.push(where + ':micro'));
};
setTimeout(() => at('timer'), 0);
setImmediate(() => at('immediate'));
fs.stat('.', () => at('fs'));
process.on('exit', () => {
  const out = [];
  for (const w of ['fs', 'immediate', 'timer']) {
    const s = log.indexOf(w + ':settled');
    out.push(w + (s > log.indexOf(w + ':tick') && s > log.indexOf(w + ':micro') ? ' ok' : ' ' + log.join(',')));
  }
  console.log(out.join('; '));
});`,
    stdout: 'fs ok; immediate ok; timer ok\n',
    exitCode: 0,
  },
  'a pending call keeps the run alive': {
    code: `require('rifty:host').echo('late').then((v) => console.log(v));`,
    stdout: 'late\n',
    exitCode: 0,
  },
  'process.exit() does not wait for a pending call': {
    code: `const host = require('rifty:host');
host.echo(1).then(() => console.log('never'));
process.on('exit', (c) => console.log('exit', c));
process.exit(2);`,
    stdout: 'exit 2\n',
    exitCode: 2,
  },
  "a call from a natural end's exit listener never settles": {
    code: `const host = require('rifty:host');
process.on('exit', () => { host.echo(1).then(() => console.log('never')); console.log('exit listener'); });`,
    stdout: 'exit listener\n',
    exitCode: 0,
  },
  "a host error caught: an Error with the function's message and code, nothing else": {
    code: `const host = require('rifty:host');
host.downloadImage('https://evil.example/').catch((e) => console.log(e.name, e.message, e.code, Object.keys(e).join(), e instanceof Error, e.stack));`,
    stdout: 'Error host not allowed E_DENIED code true Error: host not allowed\n',
    exitCode: 0,
  },
};

/** Each value through `echo` and back: equal by `Object.is` at every leaf, fresh, bytes own range. */
export const VALUES = `const host = require('rifty:host');
const same = (a, b) => {
  if (a instanceof Uint8Array) return b instanceof Uint8Array && Object.getPrototypeOf(b) === Uint8Array.prototype && b.byteOffset === 0 && b.buffer.byteLength === a.byteLength && a.length === b.length && a.every((x, i) => x === b[i]);
  if (Array.isArray(a)) return Array.isArray(b) && a !== b && a.length === b.length && a.every((x, i) => i in b && same(x, b[i]));
  if (typeof a === 'object' && a !== null) {
    const ka = Reflect.ownKeys(a), kb = Reflect.ownKeys(b);
    return a !== b && Object.getPrototypeOf(b) === Object.prototype && ka.length === kb.length && ka.every((k, i) => k === kb[i] && Object.getOwnPropertyDescriptor(b, k).enumerable && same(a[k], b[k]));
  }
  return Object.is(a, b);
};
const big = new Uint8Array(1000).map((_, i) => i);
const cases = {
  string: 'quarter', empty: '', unicode: 'é∑😀', lone: '\\ud800x\\udfff', latin1: '\\u00ff\\u0000',
  zero: 0, negZero: -0, nan: NaN, inf: Infinity, negInf: -Infinity, frac: 1.5, max: Number.MAX_VALUE,
  yes: true, no: false, nil: null, undef: undefined,
  object: { a: 1, b: { c: [1, 'x', null] } }, emptyObject: {}, emptyArray: [],
  undefinedProp: { u: undefined }, undefinedItem: [undefined, null],
  protoKey: JSON.parse('{"__proto__":{"polluted":1},"x":2}'), intKeys: { b: 1, 2: 'two', 1: 'one', a: 0 },
  bytes: new Uint8Array([1, 2, 3]), buffer: Buffer.from('abc'), view: big.subarray(10, 20), noBytes: new Uint8Array(0),
  nested: [[[{ deep: [new Uint8Array([9])] }]]],
};
(async () => {
  const out = [];
  for (const [name, value] of Object.entries(cases)) out.push(name + ':' + (same(value, await host.echo(value)) ? 'ok' : 'DIFF'));
  console.log(out.join(' '));
  console.log(({}).polluted === undefined);
})();`;
