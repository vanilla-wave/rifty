/**
 * Node's `process.env` shape (v24.16.0): its prototype is an object whose own `constructor` is an
 * anonymous function (V8's env ObjectTemplate) over `Object.prototype` — so `console.log(env)`
 * prints `{ FOO: 'bar' }`, not `[Object: null prototype] …`, and `env.hasOwnProperty` is inherited.
 * One prototype per realm. Parity `process/env-prototype`.
 */
// biome-ignore lint/complexity/useArrowFunction: the constructor needs a `prototype` (an arrow has none).
const NodeEnvConstructor = (() => function () {})();

/** A `process.env` of `entries` (own enumerable string-keyed copies, as `{ ...entries }`). */
export function nodeProcessEnv(
  entries: Readonly<Record<string, string | undefined>> = {},
): Record<string, string | undefined> {
  return Object.assign(
    Object.create(NodeEnvConstructor.prototype) as Record<string, string | undefined>,
    entries,
  );
}
