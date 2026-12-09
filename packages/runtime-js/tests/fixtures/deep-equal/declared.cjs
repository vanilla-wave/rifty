// Deep equality rows where rifty is declared unlike Node (compat modules.md «Deep equality»), same
// line format as `shapes.cjs`. Both answers are pinned in `declared.json` and held on every host
// (runtime-js `deep-equal.test.ts`, isolate-host `deep-equal.test.ts`, browser-unit
// `deep-equal.spec.ts`): a change on either side is seen.
// - longer than the key-list bound (bindings.ts `KEY_LIST_BOUND`): an extra own string key is not
//   seen (`backlog/runtime-js/deep-equal-long-array-keys`);
// - `isPromise` reads the `[[Class]]` brand: a non-promise that answers `[object Promise]` compares
//   as a promise, by identity; a promise with another `Symbol.toStringTag` compares by its keys
//   (`backlog/runtime-js/util-types-is-promise-brand`).
'use strict';
const assert = require('assert');
const util = require('util');

const verdict = (fn) => {
  try {
    return fn() === false ? 'F' : 'T';
  } catch (e) {
    return e && e.code === 'ERR_ASSERTION' ? 'F' : `THROW:${(e && (e.code || e.name)) || e}`;
  }
};
const passes = (method) => (a, b) => assert[method](a, b);
const ABOVE = 4096 + 1;
const withKey = (o) => Object.assign(o, { x: 1 });

const ROWS = [
  ['u8-extra-key-above-bound', () => [withKey(new Uint8Array(ABOVE)), new Uint8Array(ABOVE)]],
  ['buffer-extra-key-above-bound', () => [withKey(Buffer.alloc(ABOVE)), Buffer.alloc(ABOVE)]],
  ['array-extra-key-above-bound', () => [withKey(new Array(ABOVE).fill(0)), new Array(ABOVE).fill(0)]],
  ['promise-forged-tag', () => [{ [Symbol.toStringTag]: 'Promise' }, { [Symbol.toStringTag]: 'Promise' }]],
  ['promise-prototype-object', () => [Object.create(Promise.prototype), Object.create(Promise.prototype)]],
  ['promise-proxy', () => {
    const p = Promise.resolve(1);
    return [new Proxy(p, {}), new Proxy(p, {})];
  }],
  ['promise-other-tag', () => {
    const tagged = () => Object.defineProperty(Promise.resolve(1), Symbol.toStringTag, { value: 'X' });
    return [tagged(), tagged()];
  }],
];

for (const [label, make] of ROWS) {
  console.log(
    label,
    [
      verdict(() => passes('deepEqual')(...make())),
      verdict(() => passes('deepStrictEqual')(...make())),
      verdict(() => util.isDeepStrictEqual(...make())),
      verdict(() => passes('partialDeepStrictEqual')(...make())),
    ].join(' '),
  );
}
