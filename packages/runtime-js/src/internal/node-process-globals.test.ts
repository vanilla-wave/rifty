import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { captureNodeProcessGlobals } from './node-process-globals.ts';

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
    expect(restore()).toEqual({ unrestored: null, retire: false });
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(
      before.prepareStackTrace,
    );
    expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(
      before.stackTraceLimit,
    );

    const again = captureNodeProcessGlobals(false);
    Reflect.deleteProperty(Error, 'prepareStackTrace');
    Object.defineProperty(Error, 'stackTraceLimit', { get: () => 1, configurable: true });
    expect(again()).toEqual({ unrestored: null, retire: false });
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
  const cases: readonly [string, string, unknown][] = [
    [
      'Object.freeze(Error), nothing changed: nothing to restore',
      'Object.freeze(Error);',
      { unrestored: null, retire: false },
    ],
    [
      'Object.preventExtensions(Error), nothing changed',
      'Object.preventExtensions(Error);',
      { unrestored: null, retire: false },
    ],
    [
      'a hook set, then Error frozen: the realm retires',
      'Error.prepareStackTrace = () => "guest"; Object.freeze(Error);',
      { unrestored: null, retire: true },
    ],
    [
      'a non-configurable redefinition: the realm retires',
      'Object.defineProperty(Error, "stackTraceLimit", { value: 2, configurable: false });',
      { unrestored: null, retire: true },
    ],
  ];
  for (const [label, guest, expected] of cases) {
    it(label, () => {
      const code = `import { captureNodeProcessGlobals } from ${JSON.stringify(MODULE)};
const restore = captureNodeProcessGlobals(false); ${guest}
process.stdout.write(JSON.stringify(restore()));`;
      const child = spawnSync(TSX, ['--eval', code], { encoding: 'utf8' });
      expect(child.status, child.stderr).toBe(0);
      expect(JSON.parse(child.stdout)).toEqual(expected);
    });
  }
});
