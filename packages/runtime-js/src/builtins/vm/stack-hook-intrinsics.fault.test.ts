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

  // Review rounds 3–4 (N1, N2, N3): every intrinsic the projection captured, each with a
  // poison that breaks the projected trace if that one capture went live again. Node (no
  // projection) prints `f:6:/virtual/c d.js:f (/virtual/c d.js:6:10):<frames>` for each.
  const OFFSET_FN = `const make = runInThisContext('(function f() {\\n  return new Error("in");\\n})', { filename: '/virtual/c d.js', lineOffset: 4 });`;
  const READ = `const read = () => { Error.prepareStackTrace = (_e, s) => s[0].getFunctionName() + ':' + s[0].getLineNumber() + ':' + s[0].getScriptNameOrSourceURL() + ':' + s[0] + ':' + s.length; const out = make().stack; Error.prepareStackTrace = undefined; return out; };`;
  const NODE = /^f:6:\/virtual\/c d\.js:f \(\/virtual\/c d\.js:6:10\):\d+$/;
  it.each([
    ['Reflect.get', "Reflect.get = () => 'poisoned';"],
    // Put back after the read: tsx's own `process.emit` calls it at exit.
    [
      'Reflect.apply',
      "const apply = Reflect.apply; Reflect.apply = () => { throw new Error('poisoned apply'); };",
      'Reflect.apply = apply;',
    ],
    ['the array iterator (Array.from)', 'Array.prototype[Symbol.iterator] = function* () {};'],
    ['Array.from', 'Array.from = () => [];'],
    [
      'Reflect.defineProperty',
      'const define = Reflect.defineProperty; Reflect.defineProperty = () => true;',
      'Reflect.defineProperty = define;',
    ],
    [
      'an Array.prototype index setter',
      "Object.defineProperty(Array.prototype, '0', { set() {}, configurable: true });",
    ],
    ['Array.isArray', 'Array.isArray = () => false;'],
    ['WeakSet.prototype.has', 'WeakSet.prototype.has = () => true;'],
    [
      'WeakSet.prototype.add',
      "WeakSet.prototype.add = () => { throw new Error('poisoned add'); };",
    ],
    ['String', "globalThis.String = () => 'poisoned';"],
    ['String.prototype.lastIndexOf', 'String.prototype.lastIndexOf = () => -1;'],
    ['String.prototype.slice', "String.prototype.slice = () => '';"],
    ['String.prototype.startsWith', 'String.prototype.startsWith = () => false;'],
    ['String.fromCharCode', "String.fromCharCode = () => '?';"],
    ['RegExp.prototype.exec', 'RegExp.prototype.exec = () => null;'],
    ['Number', "globalThis.Number = () => { throw new Error('poisoned Number'); };"],
    ['Number.parseInt', 'Number.parseInt = () => 0;'],
  ] as [string, string, string?][])(
    'a replaced %s: the hook sees Node’s projected trace',
    (_name, poison, restore = '') => {
      const [before, after] = JSON.parse(
        run(`${OFFSET_FN}\n${READ}\nconst before = read();\n${poison}\nconst after = read();
${restore}
process.stdout.write(JSON.stringify([before, after]));`),
      ) as [string, string];
      expect(before).toMatch(NODE);
      expect(after).toBe(before);
    },
  );

  // Review round 4, N4: the identity is minted with captured methods too.
  it.each([
    ['RegExp.prototype[Symbol.replace]', "RegExp.prototype[Symbol.replace] = () => 'X';"],
    ['String.prototype.charCodeAt', 'String.prototype.charCodeAt = () => 0x41;'],
    ['String.prototype.toUpperCase', "String.prototype.toUpperCase = () => 'ZZ';"],
    ['String.prototype.padStart', "String.prototype.padStart = () => 'ZZ';"],
    ['Number.prototype.toString', "Number.prototype.toString = () => 'zz';"],
  ])('a replaced %s before runInThisContext: Node’s frame', (_name, poison) => {
    const out = run(`${poison}
const g = runInThisContext('(function g() {\\n  return new Error("in");\\n})', { filename: '/virtual/é f.js', lineOffset: 2 });
process.stdout.write(g().stack.split('\\n')[1]);`);
    expect(out).toBe('    at g (/virtual/é f.js:4:10)');
  });
});
