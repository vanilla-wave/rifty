import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NodeProcess } from '../builtins/process.ts';
import { captureNodeProcessGlobals } from './node-process-globals.ts';

it('identifies the non-extensible process when an identity slot was deleted', () => {
  const proc = new NodeProcess();
  const restore = captureNodeProcessGlobals(false, proc);
  Reflect.deleteProperty(proc, 'arch');
  Object.preventExtensions(proc);
  expect(restore()).toEqual({
    unrestored: null,
    retire: true,
    lostValue: 'process.arch deleted while process is not extensible',
  });
});

// ADR-0581: a realm reused for in-place `node` processes gives each one Node's
// starting `Error.prepareStackTrace` / `Error.stackTraceLimit`; a slot that
// cannot go back retires the realm, never the program's own result.
describe('captureNodeProcessGlobals restores the Error stack slots', () => {
  it('assigned, deleted and redefined slots come back as captured', () => {
    const before = {
      prepareStackTrace: Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace'),
      stackTraceLimit: Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'),
    };
    const restore = captureNodeProcessGlobals(false);
    Error.prepareStackTrace = () => 'guest';
    Error.stackTraceLimit = 3;
    expect(restore()).toEqual({ unrestored: null, retire: false, lostValue: null });
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(
      before.prepareStackTrace,
    );
    expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(
      before.stackTraceLimit,
    );

    const again = captureNodeProcessGlobals(false);
    Reflect.deleteProperty(Error, 'prepareStackTrace');
    Object.defineProperty(Error, 'stackTraceLimit', { get: () => 1, configurable: true });
    expect(again()).toEqual({ unrestored: null, retire: false, lostValue: null });
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(
      before.prepareStackTrace,
    );
    expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(
      before.stackTraceLimit,
    );
  });

  // Freezing `Error` would poison this test worker: each case runs in a fresh Node process.
  const MODULE = fileURLToPath(new URL('./node-process-globals.ts', import.meta.url));
  const TSX = fileURLToPath(new URL('../../../../node_modules/.bin/tsx', import.meta.url));
  const RESTORED = { unrestored: null, retire: false, lostValue: null };
  const RETIRE = { unrestored: null, retire: true, lostValue: null };
  const LOST = (slot: string) => ({ unrestored: null, retire: true, lostValue: slot });
  // [label, guest code, restore() result, what the slots read afterwards]
  const cases: readonly [string, string, unknown][] = [
    [
      'an attribute only: stackTraceLimit non-enumerable',
      'Object.defineProperty(Error, "stackTraceLimit", { enumerable: false });',
      RESTORED,
    ],
    [
      'an attribute only: prepareStackTrace non-writable',
      'Object.defineProperty(Error, "prepareStackTrace", { writable: false });',
      RESTORED,
    ],
    [
      'an attribute only: prepareStackTrace enumerable',
      'Object.defineProperty(Error, "prepareStackTrace", { enumerable: true });',
      RESTORED,
    ],
    [
      'Object.freeze(Error), values unchanged: attributes cannot go back',
      'Object.freeze(Error);',
      RETIRE,
    ],
    ['Object.seal(Error)', 'Object.seal(Error);', RETIRE],
    ['Object.preventExtensions(Error)', 'Object.preventExtensions(Error);', RETIRE],
    [
      'a hook set, then Error frozen',
      'Error.prepareStackTrace = () => "guest"; Object.freeze(Error);',
      LOST('Error.prepareStackTrace changed and made read-only and non-configurable'),
    ],
    [
      'stackTraceLimit made non-configurable',
      'Object.defineProperty(Error, "stackTraceLimit", { configurable: false });',
      RETIRE,
    ],
    // Review round 4, N1: the attributes stay lost, the value goes back alone.
    [
      'stackTraceLimit changed, then Error sealed',
      'Error.stackTraceLimit = 3; Object.seal(Error);',
      RETIRE,
    ],
    [
      'stackTraceLimit changed and made non-configurable, still writable',
      'Error.stackTraceLimit = 3; Object.defineProperty(Error, "stackTraceLimit", { configurable: false });',
      RETIRE,
    ],
    [
      'stackTraceLimit a non-configurable getter',
      'Object.defineProperty(Error, "stackTraceLimit", { get: () => 10, configurable: false });',
      LOST('Error.stackTraceLimit replaced by a non-configurable accessor'),
    ],
    [
      'prepareStackTrace deleted, then Error non-extensible',
      'delete Error.prepareStackTrace; Object.preventExtensions(Error);',
      LOST('Error.prepareStackTrace deleted while Error is not extensible'),
    ],
  ];
  for (const [label, guest, expected] of cases) {
    it(label, () => {
      const code = `import { captureNodeProcessGlobals } from ${JSON.stringify(MODULE)};
const slots = () => JSON.stringify(['prepareStackTrace', 'stackTraceLimit'].map((k) => Object.getOwnPropertyDescriptor(Error, k)));
const before = slots();
const restore = captureNodeProcessGlobals(false); ${guest}
const result = restore();
process.stdout.write(JSON.stringify({ result, restored: before === slots() }));`;
      const child = spawnSync(TSX, ['--eval', code], { encoding: 'utf8' });
      expect(child.status, child.stderr).toBe(0);
      const { result, restored } = JSON.parse(child.stdout) as {
        result: unknown;
        restored: boolean;
      };
      expect(result).toEqual(expected);
      // Restored means every attribute is back; a retire leaves the realm for replacement.
      if (expected === RESTORED) expect(restored).toBe(true);
    });
  }
});
