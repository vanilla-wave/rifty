/**
 * Printing a value that holds a long typed array on the isolate host: no index key is listed. What
 * the memory rows hold is the memory of a listing, not the time of a walk (that is
 * `packages/runtime-js/src/repl/inspect-typed-array-cost.test.ts`). 16 and 64 MiB under the default 256 MiB: on V8 13.6 `Object.keys`,
 * `for…in` and `Reflect.ownKeys` end the run by memory from 8 MiB, `Object.values` from 64 MiB.
 */
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

/** Node's text on one line: rifty breaks no lines (`runtime-js/util-surface-completions`). */
const oneLine = (text: string): string =>
  text.replace(/\n +/gu, ' ').replace(/\n(?=[}\])])/gu, ' ');

const KINDS = [
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
];

describe('isolate: a value holding a long typed array', () => {
  it.each([16, 64])('a Buffer of %i MiB: Node’s line', { timeout: 60_000 }, async (mib) => {
    const code = `
      const body = Buffer.alloc(${mib} << 20);
      console.log({ body });
      console.log(body);
      console.log([body]);
      console.log(new Map([['k', body]]));
      console.log({ a: { b: body } });
      console.error(require('util').inspect(new Set([body])));
      try { new (require('events'))().emit('error', { code: 1, body }); } catch (e) { console.log(e.message); }
      try { new (require('events'))().emit('error', body); } catch (e) { console.log(e.message); }`;
    const node = await nodeEval(code);
    const guest = await runCode(code);
    expect(guest).toMatchObject({ exitCode: 0, stdout: oneLine(node.stdout) });
    expect(guest.stderr).toBe(oneLine(node.stderr));
  });

  it.each(KINDS)('%s of 64 MiB: rifty’s declared line', { timeout: 60_000 }, async (kind) => {
    const guest = await runCode(`
      if (typeof ${kind} === 'undefined') { console.log('absent'); } else {
        const v = new ${kind}((64 << 20) / ${kind}.BYTES_PER_ELEMENT);
        console.log({ v });
        console.log(v.length);
      }`);
    expect(guest.exitCode, guest.termination).toBe(0);
    if (guest.stdout === 'absent\n') return;
    const zero = kind.startsWith('Big') ? '0n' : '0';
    const items = Array.from({ length: 30 }, (_, i) => `${i}: ${zero}`).join(', ');
    const [line, length] = guest.stdout.split('\n');
    expect(line).toBe(`{ v: ${kind} { ${items}, ... ${Number(length) - 30} more keys } }`);
  });

  it.each([
    ['Array.from throws', "Array.from = () => { throw new Error('pf'); };"],
    ['Array.from lies', "Array.from = () => ['0', '1'];"],
    // Values print through the live `String` at any length, as before
    // (`runtime-js/post-guest-paths-use-replaceable-intrinsics`); keys do not.
    ['String lies', "globalThis.String = function () { return 'zz'; };", 'zz'],
    [
      'an accessor at an index of Array.prototype',
      "Object.defineProperty(Array.prototype, '3', { configurable: true, get: () => 'x', set() {} });",
    ],
    ['every object iterable', 'Object.prototype[Symbol.iterator] = function* () { yield 7; };'],
  ])(
    'a guest’s replaced intrinsic (%s): the same line',
    { timeout: 60_000 },
    async (_, poison, value = '0') => {
      const print = 'console.log(new Uint8Array(65537)); console.log(Buffer.alloc(65537));';
      const plain = await runCode(print);
      expect(plain.stdout).toMatch(
        /^Uint8Array \{ 0: 0, .*, 29: 0, \.\.\. 65507 more keys \}\n<Buffer 00 /u,
      );
      expect(await runCode(`${poison} ${print}`)).toMatchObject({
        stdout: plain.stdout.replace(/(?<=\d: )0/gu, value),
        stderr: '',
        exitCode: 0,
      });
    },
  );

  it('a fatal error holding one: the run ends by the error', { timeout: 60_000 }, async () => {
    const guest = await runCode(
      'throw Object.assign(new Error("boom"), { body: Buffer.alloc(64 << 20) })',
    );
    expect(guest.termination).toBeUndefined();
    expect(guest.exitCode).toBe(1);
    expect(guest.stderr).toMatch(/body: <Buffer 00 00 .* 67108814 more bytes>/u);
  });
});
