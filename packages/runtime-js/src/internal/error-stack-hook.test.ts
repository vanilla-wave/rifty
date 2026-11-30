import { spawnSync } from 'node:child_process';
import { STACK_HOOK_OWNER, kIsNodeError } from '@riftydev/io/errors';
import { describe, expect, it } from 'vitest';
import url from '../builtins/url.ts';
import {
  formatStackTrace,
  installRealmStackHook,
  installStackProjection,
  readPrepareStackTrace,
} from './error-stack-hook.ts';

// ADR-0581. A realm that has the slot (Node's, the in-process host; here
// vitest's hook on top of it) is left as it is. The default's text against
// live Node's `ErrorPrepareStackTrace` in a fresh `node -e` (the test realm's
// slot is vitest's, not Node's); frames are the carriers' (node-file rows).

const ROWS = `class Late extends Error { constructor() { super(); this.message = 'late'; } }
const caught = (fn) => { try { fn(); } catch (e) { return e; } };
module.exports = [new Error('x'), new Late(), new RangeError(), { name: 'N', message: 'm', code: 'C' }, { name: '', message: '' }, caught(() => require('url').format(1))];`;

function nodeHeaders(): string[] {
  const code = `${ROWS}\nprocess.stdout.write(JSON.stringify(module.exports.map((e) => Error.prepareStackTrace(e, []))));`;
  const child = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  expect(child.status, child.stderr).toBe(0);
  return JSON.parse(child.stdout) as string[];
}

function riftyRows(): object[] {
  const module = { exports: [] as object[] };
  const require = (id: string) => {
    if (id !== 'url') throw new Error(id);
    return url;
  };
  new Function('module', 'require', ROWS)(module, require);
  return module.exports;
}

describe('installRealmStackHook in a realm that has the slot', () => {
  it('keeps the descriptor and value', () => {
    const before = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    expect(before).toBeDefined();
    installRealmStackHook();
    expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')).toEqual(before);
  });
});

describe("the realm default's header equals live Node's ErrorPrepareStackTrace", () => {
  it('errors, objects and a rifty copy of Node errors (`Name [CODE]: message`)', () => {
    const rifty = riftyRows().map((error) => formatStackTrace(error, []));
    expect(rifty).toEqual(nodeHeaders());
    expect(rifty.at(-1)).toBe(
      'TypeError [ERR_INVALID_ARG_TYPE]: The "urlObject" argument must be one of type object or string. Received type number (1)',
    );
  });
});

// A production realm can hold two bundles' copies of these modules (kernel worker + node-entry).
describe('a second module copy in the same realm', () => {
  it('reads the same kIsNodeError', async () => {
    const specifier = '../../../io/src/errors.ts?second-copy';
    const copy = (await import(/* @vite-ignore */ specifier)) as {
      kIsNodeError: symbol;
    };
    expect(copy.kIsNodeError).toBe(kIsNodeError);
  });

  it("delegates to the first copy's owner (ADR-0450 accessor installed by either)", async () => {
    const before = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    const specifier = './error-stack-hook.ts?second-copy';
    const copy = (await import(/* @vite-ignore */ specifier)) as {
      readPrepareStackTrace: () => unknown;
    };
    try {
      expect(installStackProjection()).toBe(true);
      const hook = () => 'hook';
      Error.prepareStackTrace = hook;
      expect(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')?.get).toBeTypeOf(
        'function',
      );
      expect(copy.readPrepareStackTrace()).toBe(hook);
      expect(readPrepareStackTrace()).toBe(hook);
    } finally {
      if (before) Object.defineProperty(Error, 'prepareStackTrace', before);
    }
  });
});

// Fault (review round 1, N1): a guest holding the registry key gets only what `Error` and
// `vm` already give it — the published owner is frozen and takes no caller-supplied code.
describe('the published owner, as a guest reaches it', () => {
  it('is frozen and ignores an injected projection', () => {
    const before = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    const reached = Reflect.get(globalThis, STACK_HOOK_OWNER) as Record<string, unknown> & {
      installProjection: (poison: unknown) => boolean;
    };
    try {
      expect(Object.isFrozen(reached)).toBe(true);
      expect(Reflect.set(reached, 'installProjection', () => true)).toBe(false);
      expect(Reflect.set(reached, 'format', () => 'poison')).toBe(false);
      expect(
        reached.installProjection(() => {
          throw new Error('poison');
        }),
      ).toBe(true);
      Reflect.set(Error, 'prepareStackTrace', undefined);
      expect(formatStackTrace(new Error('x'), [])).toBe('Error: x');
      expect(typeof new Error('y').stack).toBe('string');
    } finally {
      if (before) Object.defineProperty(Error, 'prepareStackTrace', before);
    }
  });
});
