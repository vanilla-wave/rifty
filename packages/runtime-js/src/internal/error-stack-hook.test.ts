import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import url from '../builtins/url.ts';
import { formatStackTrace, installRealmStackHook } from './error-stack-hook.ts';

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
