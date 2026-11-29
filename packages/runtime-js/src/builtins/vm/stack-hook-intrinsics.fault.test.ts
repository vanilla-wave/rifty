import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Review round 2, nit 8 (ADR-0581 owner, ADR-0450 projection): a guest that replaced
// `WeakMap.prototype.set` or `Function.prototype.bind` does not reach a hooked `.stack`
// read — the owner and the projection call the intrinsics captured at load. Each case runs
// in a fresh Node process: the poison would break this test runner too.

const VM = fileURLToPath(new URL('./index.ts', import.meta.url));
const TSX = fileURLToPath(new URL('../../../../../node_modules/.bin/tsx', import.meta.url));

function run(body: string): string {
  const code = `import { runInThisContext } from ${JSON.stringify(VM)};\n${body}`;
  const child = spawnSync(TSX, ['--eval', code], { encoding: 'utf8' });
  expect(child.status, child.stderr).toBe(0);
  return child.stdout;
}

describe('a hooked stack read with poisoned intrinsics', () => {
  it('a replaced WeakMap.prototype.set: the hook still runs (accessor mode)', () => {
    const out = run(`runInThisContext('0', { filename: '/virtual/a.js', lineOffset: 1 });
WeakMap.prototype.set = () => { throw new Error('poisoned set'); };
Error.prepareStackTrace = (_e, sites) => 'hook:' + (sites.length > 0);
process.stdout.write(String(new Error('x').stack));`);
    expect(out).toBe('hook:true');
  });

  it("a replaced Function.prototype.bind: an offset frame's CallSite methods are V8's", () => {
    const out =
      run(`const make = runInThisContext('(function f() {\\n  return new Error("in");\\n})', { filename: '/virtual/b.js', lineOffset: 4 });
Function.prototype.bind = function poisoned() { return () => 'poisoned'; };
Error.prepareStackTrace = (_e, sites) => sites[0].getFunctionName() + ':' + sites[0].getLineNumber();
process.stdout.write(String(make().stack));`);
    expect(out).toBe('f:6');
  });

  // Review round 3, N1: the rest of the projection's path.
  const OFFSET_FN = `const make = runInThisContext('(function f() {\\n  return new Error("in");\\n})', { filename: '/virtual/c d.js', lineOffset: 4 });`;
  it('a replaced Array.from: every projected CallSite is handed to the hook', () => {
    const out = run(`${OFFSET_FN}
const count = () => { Error.prepareStackTrace = (_e, s) => s.length; const n = make().stack; Error.prepareStackTrace = undefined; return n; };
const before = count();
Array.from = () => [];
process.stdout.write(String(count() === before && before > 0));`);
    expect(out).toBe('true');
  });

  it('a replaced String.prototype.startsWith / RegExp.prototype.exec / Number: positions stay', () => {
    const out = run(`${OFFSET_FN}
String.prototype.startsWith = () => false;
RegExp.prototype.exec = () => null;
globalThis.Number = () => { throw new Error('poisoned Number'); };
Error.prepareStackTrace = (_e, sites) => sites[0].getFunctionName() + ':' + sites[0].getLineNumber() + ':' + sites[0].getScriptNameOrSourceURL();
process.stdout.write(String(make().stack));`);
    expect(out).toBe('f:6:/virtual/c d.js');
  });
});
