import { describe, expect, it } from 'vitest';
import { captureNodeProcessGlobals } from './node-process-globals.ts';

// ADR-0581: a realm reused for in-place `node` processes gives each one Node's
// starting `Error.prepareStackTrace` / `Error.stackTraceLimit`.
describe('captureNodeProcessGlobals restores the Error stack slots', () => {
  it('assigned, deleted and redefined slots come back as captured', () => {
    const before = {
      prepareStackTrace: Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace'),
      stackTraceLimit: Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'),
    };
    const restore = captureNodeProcessGlobals(false);
    Error.prepareStackTrace = () => 'guest';
    Error.stackTraceLimit = 3;
    expect(restore()).toBeNull();
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(
      before.prepareStackTrace,
    );
    expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(
      before.stackTraceLimit,
    );

    const again = captureNodeProcessGlobals(false);
    Reflect.deleteProperty(Error, 'prepareStackTrace');
    Object.defineProperty(Error, 'stackTraceLimit', { get: () => 1, configurable: true });
    expect(again()).toBeNull();
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(
      before.prepareStackTrace,
    );
    expect(Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')).toEqual(
      before.stackTraceLimit,
    );
  });
});
