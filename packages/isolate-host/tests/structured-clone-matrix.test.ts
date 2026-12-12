/**
 * `structuredClone` + the `worker_threads` marks in the isolate guest (ADR-0598): the generated matrix (`fixtures/structured-clone/matrix.cjs`:
 * value kinds × containers, transfer buffers × lists, argument errors, scenarios) as one program run by
 * live `node`, a sandbox `exec` and `runCode`. Each row (value, prototype, descriptors, identity, thrown
 * name/code/message, getter order) equals Node's, except the declared rows: pinned in
 * `structured-clone-pins.json` (the guest's record, which must still differ from Node's), each under a
 * reason below. Stability of Node's side: the probe (`reference/isolate-guest-structured-clone`, 20 plain
 * runs + 20 beside a busy loop).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const matrix = require('./fixtures/structured-clone/matrix.cjs') as {
  cases(): { id: string }[];
  program(list: { id: string }[]): string;
};
const PINS = JSON.parse(readFileSync(join(here, 'structured-clone-pins.json'), 'utf8')) as Record<
  string,
  string
>;
const NAME = 'p.cjs';
const source = matrix.program(matrix.cases());

/**
 * The declared classes (ADR-0598 §6): a pinned row's id is in exactly one; each holds ≥1 pin, so a
 * class whose rows all equal Node is stale. Owner after the colon.
 */
const DECLARED: Readonly<Record<string, RegExp>> = {
  // V8 makes a second object over the same memory; JS cannot (and cannot probe growable-SAB
  // tracking without mutating the SAB): ADR-0598, compat.
  'SharedArrayBuffer clone is the same object':
    /^(value\/(sharedarraybuffer|sharedarraybuffer-growable|ta-on-sab)\/|scenario\/(sab-shared|sab-own-prop-and-proto|gsab-view-post-grow-tracking|describe-gsab-view-class-name-at-end)$)/,
  // No side-effect-free brand in JS: runtime-js `util-types.ts` (the same declared class).
  'Promise/iterator/arguments told by prototype or [[Class]]':
    /^value\/(promise-like-object|promise-null-proto|iterator-like-object|map-iterator-null-proto|generator-null-proto|arguments-tagged)\//,
  // Node clones; a loud gap: ADR-0598, compat.
  'WebAssembly.Module / shared Memory':
    /^(value\/(wasm-module|wasm-memory-shared)\/|scenario\/wasm-memory-shared-no-detach$)/,
  // The API is a guest gap; the pin is the gap, so a row whose API appears turns red: their gaps.
  'API absent in the guest':
    /^value\/(keyobject|blocklist|socketaddress|histogram|eventloop-histogram)\//,
  // rifty's `process` own keys: `runtime-js/process-own-keys-node-order`.
  'process own-key order': /^value\/process\//,
  // rifty's plain `process.env` does not coerce object values on assignment: `runtime-js/process-env-node-prototype`.
  'process.env object value coercion': /^scenario\/process-env-object-value-coercion$/,
  // No namespace brand: `runtime-js/esm-namespace-brand`.
  'ES module namespace clones': /^scenario\/esm-namespace$/,
  // No fd hand-over inside one isolate: ADR-0598, compat.
  'FileHandle transfer gap':
    /^scenario\/(filehandle-transfer|filehandle-transfer-open-atomic-buf)$/,
  // V8 keeps an array's internal HOLEY_ELEMENTS / DICTIONARY_ELEMENTS kind after descriptors
  // become plain data properties; not observable from JS: ADR-0598, compat.
  'Array elements-kind history (holey/dictionary)':
    /^scenario\/(holey-filled-then-prop-added|dict-elements-redefined-then-prop-added)$/,
  // V8 erases a view's offset/length slots once its buffer detaches; previously unseen views over a
  // prior/transferred buffer throw a narrow NotImplementedError (except detached RAB DataView,
  // which keeps Node-equal DataCloneError where slot loss is indistinguishable from OOB): ADR-0598, compat.
  'Detached view over prior/transferred buffer':
    /^(scenario\/late-view-sibling-detached$|late-detached-view\/((ord\/(Uint8Array|DataView)|rab\/Uint8Array)\/[^/]+|rab\/DataView\/(0-0|0-track))\/(prior-other|prior-b-other|transfer-only-b)$)/,
  // V8 reads SharedFunctionInfo::Name, which pure JS cannot separate from a replaced own `.name`
  // on an anonymous/inferred function or class without invoking getters: ADR-0598, compat.
  'Inferred/anonymous constructor name with replaced .name':
    /^scenario\/inferred-ctor-name-accessor-and-forced$/,
  // Guest builtins are esbuild-bundled JS functions: compat row `Builtin function names`.
  'Bundled builtin function source text': /^scenario\/bundled-builtin-fn-describe$/,
  // Custom Error.prepareStackTrace sees internal guest frames: `runtime-js/isolate-error-stack-runtime-frames`.
  'Custom Error.prepareStackTrace sees internal serializer frames':
    /^scenario\/prepare-stack-trace-internal-frames$/,
};
const classOf = (id: string): string[] =>
  Object.keys(DECLARED).filter((name) => (DECLARED[name] as RegExp).test(id));

const parse = (stdout: string): Map<string, string> =>
  new Map(
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => {
        const [id, rec] = JSON.parse(line) as [string, unknown];
        return [id, JSON.stringify(rec)] as const;
      }),
  );

let node: Map<string, string>;
beforeAll(async () => {
  if (process.version !== 'v24.16.0')
    throw new Error(`oracle is Node v24.16.0, this is ${process.version}`);
  const dir = mkdtempSync(join(tmpdir(), 'structured-clone-'));
  try {
    writeFileSync(join(dir, NAME), source);
    const r = await nodeRun([NAME], { cwd: dir, env: {} });
    expect({ stderr: r.stderr, status: r.status }).toEqual({ stderr: '', status: 0 });
    node = parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Rows not equal to Node's, but for the pinned ones (each must still differ, and equal its pin). */
function differences(guest: Map<string, string>): string[] {
  const out: string[] = [];
  for (const [id, want] of node) {
    const got = guest.get(id);
    const pin = PINS[id];
    if (pin === undefined) {
      if (got !== want) out.push(`${id}\n  node : ${want}\n  guest: ${got}`);
    } else if (pin === want) out.push(`${id}: pinned, but Node gives the pin`);
    else if (got !== pin) out.push(`${id}\n  pin  : ${pin}\n  guest: ${got}`);
  }
  for (const id of guest.keys()) if (!node.has(id)) out.push(`${id}: not a Node row`);
  return out;
}

it('the matrix: every pin in exactly one declared class, every class pinned', () => {
  expect(node.size).toBe(matrix.cases().length);
  const counts: Record<string, number> = Object.fromEntries(
    Object.keys(DECLARED).map((c) => [c, 0]),
  );
  const unexplained: string[] = [];
  for (const id of Object.keys(PINS)) {
    const classes = classOf(id);
    if (!node.has(id) || classes.length !== 1) unexplained.push(id);
    else counts[classes[0] as string] = (counts[classes[0] as string] as number) + 1;
  }
  expect(unexplained).toEqual([]);
  expect(Object.entries(counts).filter(([, n]) => n === 0)).toEqual([]);
});

describe('structuredClone and the marks in the isolate guest equal Node v24.16.0', () => {
  it('as a sandbox exec', { timeout: 180_000 }, async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(NAME, source);
      const r = await sb.exec(NAME, { timeoutMs: 150_000, maxOutputBytes: 64 * 2 ** 20 });
      expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
      expect(differences(parse(r.stdout))).toEqual([]);
    } finally {
      await sb.destroy();
    }
  });
  it('as runCode', { timeout: 180_000 }, async () => {
    const r = await runCode(source, { timeoutMs: 150_000, maxOutputBytes: 64 * 2 ** 20 });
    expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
    expect(differences(parse(r.stdout))).toEqual([]);
  });

  it('fresh-isolate Object.prototype descriptor pollution does not break first worker_threads load or transfer', async () => {
    const cases: readonly (readonly [string, string, boolean])[] = [
      ['get', '{ __proto__: null, value: 1, configurable: true }', false],
      ['get', '{ __proto__: null, value: 1, configurable: true }', true],
      ['get', '{ __proto__: null, get() { return 1; }, configurable: true }', false],
      ['set', '{ __proto__: null, value: 1, configurable: true }', false],
      ['set', '{ __proto__: null, value: 1, configurable: true }', true],
      ['set', '{ __proto__: null, get() { return 1; }, configurable: true }', false],
      ['enumerable', '{ __proto__: null, value: true, configurable: true }', false],
      ['enumerable', '{ __proto__: null, value: true, configurable: true }', true],
      ['configurable', '{ __proto__: null, value: false, configurable: true }', false],
      ['configurable', '{ __proto__: null, value: false, configurable: true }', true],
      ['value', '{ __proto__: null, value: 1, configurable: true }', true],
      ['writable', '{ __proto__: null, value: false, configurable: true }', true],
    ];
    for (const [prop, desc, loadBefore] of cases) {
      const code = `
        ${loadBefore ? "const WT0 = require('node:worker_threads');" : ''}
        Object.defineProperty(Object.prototype, ${JSON.stringify(prop)}, ${desc});
        try {
          const WT = ${loadBefore ? 'WT0' : "require('node:worker_threads')"};
          const ab = new ArrayBuffer(4);
          const ab2 = new ArrayBuffer(4);
          const markedBefore = WT.isMarkedAsUntransferable(ab2);
          WT.markAsUntransferable(ab2);
          const markedAfter = WT.isMarkedAsUntransferable(ab2);
          const c = structuredClone(ab, { transfer: [ab] });
          console.log(JSON.stringify([markedBefore, markedAfter, c.byteLength, ab.detached]));
        } finally {
          delete Object.prototype[${JSON.stringify(prop)}];
        }
      `;
      const oracle = await nodeRun(['-e', code], { env: {} });
      expect({ stderr: oracle.stderr, status: oracle.status }).toEqual({ stderr: '', status: 0 });
      const guest = await runCode(code, { timeoutMs: 30_000 });
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
    }
  });
});
