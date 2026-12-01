// Intrinsics a guest replaces after the stream core loaded do not reach the core: Node's
// modules read `primordials` captured at bootstrap. Each row replaces a set of intrinsics, runs
// core work, restores them, and prints the result. A throwing replacement where live Node
// completes; where Node's own live reads (`push`, `call`, …) would end Node's run too, a marking
// one: it delegates, and records each caller in the stream core (`core=`) or in a rifty module
// (`rifty=`) by function name. `--list`: the row names; `--only=<name>`: that row alone
// (the differential runs each row in its own process, so one row's crash hides no other).
const fs = require('node:fs');
const path = require('node:path');
const stream = require('node:stream');
const { pipeline } = require('node:stream/promises');

const file = path.join(__dirname, 'p1.txt');
fs.writeFileSync(file, 'hello intrinsics'); // the run's one written file
const e2s = (e) =>
  e ? `${e.code ? `${e.code}:` : ''}${String(e.message).split('\n')[0]}` : String(e);
const boom = (name) => () => {
  throw new Error(`replaced ${name} called`);
};
const { defineProperty, getOwnPropertyDescriptor } = Object;
const P = Promise;
const { apply } = Reflect;
const [split, includes, indexOf, slice, sort, join] = [
  String.prototype.split,
  String.prototype.includes,
  String.prototype.indexOf,
  String.prototype.slice,
  Array.prototype.sort,
  Array.prototype.join,
];
const TypedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
/** Callers seen by `mark` (no replaced intrinsic used on the way). */
let seen = [];
// Node's own text in any column: the generated core and io's generated `events`, and live Node's.
const CORE = [
  'streams/node/generated/node-streams.js',
  'events/generated/node-events.js',
  'node:internal/streams/',
  'node:internal/fs/streams',
  '(node:stream',
  '(node:events',
];
/** The caller of the replaced function, as `core:<fn>` / `rifty:<file>:<fn>`, or none. */
function mark() {
  const frame = apply(split, new Error().stack, ['\n'])[3] ?? '';
  const at = apply(indexOf, frame, [' at ']);
  const paren = apply(indexOf, frame, [' (']);
  const fn = paren === -1 ? '<top>' : apply(slice, frame, [at + 4, paren]);
  for (let i = 0; i < CORE.length; i++)
    if (apply(includes, frame, [CORE[i]])) {
      seen[seen.length] = `core:${fn}`;
      return;
    }
  if (apply(includes, frame, ['/packages/'])) {
    const file = apply(split, apply(split, frame, ['/']).at(-1), [':'])[0];
    seen[seen.length] = `rifty:${file}:${fn}`;
  }
}
const marking = (target) => (name) => {
  const original = target[name];
  return function (...args) {
    mark();
    return apply(original, this, args);
  };
};
/** `work` with `names` of `target` delegating and marking; its result and the distinct callers. */
async function marked(target, names) {
  seen = [];
  const v = await replaced(target, names, marking(target), work);
  const callers = [...new Set(seen)];
  apply(sort, callers, []);
  const core = callers.filter((c) => c.startsWith('core:'));
  const rifty = callers.filter((c) => c.startsWith('rifty:'));
  return `${v} core=[${apply(join, core, [' '])}] rifty=[${apply(join, rifty, [' '])}]`;
}
/** Replaces `names` of `target` for `fn`'s run, then restores them (no replaced intrinsic used). */
async function replaced(target, names, make, fn) {
  const saved = [];
  for (let i = 0; i < names.length; i++) saved[i] = getOwnPropertyDescriptor(target, names[i]);
  for (let i = 0; i < names.length; i++)
    defineProperty(target, names[i], { value: make(names[i]), configurable: true, writable: true });
  try {
    return await fn();
  } finally {
    for (let i = 0; i < names.length; i++) defineProperty(target, names[i], saved[i]);
  }
}
/** Core work: async generator stage, Transform, Writable, finished, operators, fs.ReadStream. */
async function work() {
  let out = '';
  await pipeline(
    stream.Readable.from(['a', 'b', 'c']),
    async function* (src) {
      for await (const c of src) yield String(c).toUpperCase();
    },
    new stream.Transform({
      transform(c, _e, cb) {
        cb(null, `${c}.`);
      },
    }),
    new stream.Writable({
      write(c, _e, cb) {
        out += String(c);
        cb();
      },
    }),
  );
  const mapped = await stream.Readable.from([1, 2, 3])
    .map((x) => x * 2)
    .reduce((a, x) => a + x, 0);
  let read = '';
  const rs = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 4 });
  for await (const c of rs) read += c;
  const fin = await new P((resolve) => {
    const r = new stream.PassThrough();
    stream.finished(r, (err) => resolve(err ? e2s(err) : 'ok'));
    r.end('x');
    r.resume();
  });
  return `${out} ${mapped} ${read} finished:${fin}`;
}
// Not `pop`: Node's own async-hooks context stack reads it live and the process dies outside the
// core (`popAsyncContext`), before any stream code.
const ARRAY_THROWS = ['slice', 'indexOf', 'includes', 'map', 'join', 'concat'];
// Node's own code reads these live: marking, not throwing.
const ARRAY_MARKED = ['push', 'shift', 'unshift', 'splice', 'filter', 'forEach', Symbol.iterator];
const label = (m) => (typeof m === 'symbol' ? '[Symbol.iterator]' : `.${m}`);
const rows = [
  ['nothing replaced', () => work()],
  ...ARRAY_THROWS.map((m) => [
    `Array.prototype.${m} throws`,
    () => replaced(Array.prototype, [m], boom, work),
  ]),
  ...ARRAY_MARKED.map((m) => [
    `Array.prototype${label(m)} marked`,
    () => marked(Array.prototype, [m]),
  ]),
  // Not capture rows: Node's run dies too; they compare rifty's fatal report with Node's.
  ...['shift', 'splice'].map((m) => [
    `Array.prototype.${m} throws`,
    () => replaced(Array.prototype, [m], boom, work),
  ]),
  ...['slice', 'includes', 'startsWith', 'endsWith', 'split'].map((m) => [
    `String.prototype.${m} throws`,
    () => replaced(String.prototype, [m], boom, work),
  ]),
  ...['get', 'set', 'delete'].map((m) => [
    `Map.prototype.${m} throws`,
    () => replaced(Map.prototype, [m], boom, work),
  ]),
  ['Number.isInteger throws', () => replaced(Number, ['isInteger'], boom, work)],
  ['Promise.prototype.then throws', () => replaced(Promise.prototype, ['then'], boom, work)],
  ['Promise.prototype.finally throws', () => replaced(Promise.prototype, ['finally'], boom, work)],
  // Not `apply`: Node's own uncaught-error path reads it live, so no exit handler runs after it.
  ...['call', 'bind'].map((m) => [
    `Function.prototype.${m} marked`,
    () => marked(Function.prototype, [m]),
  ]),
  // Not a capture row (Node's `once` throws too): the guard of fs's process-end step after a
  // failed `setImmediate` (`fs-io-turn.ts`, fixed by PR #472: exit 0 as Node).
  ['Function.prototype.bind throws', () => replaced(Function.prototype, ['bind'], boom, work)],
  // Modules behind the bindings (review of PR #471 round 2, S3): live Node completes each.
  ['globalThis.queueMicrotask throws', () => replaced(globalThis, ['queueMicrotask'], boom, work)],
  [
    'globalThis.queueMicrotask is a no-op',
    () => replaced(globalThis, ['queueMicrotask'], () => () => {}, work),
  ],
  [
    'TextEncoder.prototype.encode throws',
    () => replaced(TextEncoder.prototype, ['encode'], boom, work),
  ],
  ...['set', 'subarray', 'slice', 'fill'].map((m) => [
    `%TypedArray%.prototype.${m} throws`,
    () => replaced(TypedArrayPrototype, [m], boom, work),
  ]),
  ...['add', 'has', 'delete'].map((m) => [
    `Set.prototype.${m} throws`,
    () => replaced(Set.prototype, [m], boom, work),
  ]),
  // Not `floor`: the rifty column's TypeScript loader (tsx) reads it live in its own cache timer.
  ...['min', 'max'].map((m) => [`Math.${m} throws`, () => replaced(Math, [m], boom, work)]),
  ['JSON.stringify throws', () => replaced(JSON, ['stringify'], boom, work)],
  ['Array.isArray throws', () => replaced(Array, ['isArray'], boom, work)],
  ['ArrayBuffer.isView throws', () => replaced(ArrayBuffer, ['isView'], boom, work)],
  ['Symbol.for throws', () => replaced(Symbol, ['for'], boom, work)],
  ...['toLowerCase', 'indexOf', 'charCodeAt'].map((m) => [
    `String.prototype.${m} throws`,
    () => replaced(String.prototype, [m], boom, work),
  ]),
  ['RegExp.prototype.exec throws', () => replaced(RegExp.prototype, ['exec'], boom, work)],
  [
    'Object.assign and Object.entries throw',
    () => replaced(Object, ['assign', 'entries'], boom, work),
  ],
  [
    'globalThis.Symbol is another function',
    () =>
      replaced(
        globalThis,
        ['Symbol'],
        () =>
          Object.assign(boom('Symbol'), {
            asyncIterator: 'x',
            iterator: 'y',
            for: boom('Symbol.for'),
          }),
        work,
      ),
  ],
  [
    'globalThis.Promise is another class',
    () =>
      replaced(
        globalThis,
        ['Promise'],
        () =>
          class FakePromise {
            constructor() {
              throw new Error('replaced Promise constructed');
            }
          },
        work,
      ),
  ],
  [
    'Object statics throw',
    () =>
      replaced(
        Object,
        ['defineProperty', 'keys', 'getPrototypeOf', 'setPrototypeOf', 'create'],
        boom,
        work,
      ),
  ],
  [
    'Reflect.apply and Reflect.construct throw',
    () => replaced(Reflect, ['apply', 'construct'], boom, work),
  ],
];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
if (process.argv.includes('--list')) for (const [name] of rows) console.log(name);
else
  (async () => {
    for (const [name, fn] of rows) {
      if (only !== undefined && name !== only) continue;
      let v;
      try {
        v = await fn();
      } catch (e) {
        v = `threw ${e2s(e)}`;
      }
      console.log(`${name} => ${v}`);
    }
  })();
