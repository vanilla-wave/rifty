import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';

// ADR-0171 §Corrections 2026-12-07: every module sees one `Function`; only a `Function` called or
// constructed in place (`ROUTED_FORMS`, parity modules/function-import-base-across-modules)
// carries its module's import() base. Declared gaps pinned against live Node (the oracle runs
// the same files): a fix turns a row red. Equal rows: parity modules/function-identity-across-*,
// modules/function-import-base-across-modules.

const imp = (tag: string): string => `"return import('./x.mjs').then((m) => m.default) // ${tag}"`;

const FILES: Record<string, string> = {
  'x.mjs': "export default 'main-dir';\n",
  'a/x.mjs': "export default 'a-dir';\n",
  'a/mod.cjs': `
    exports.F = Function;
    exports.buildWith = (C, src) => new C(src);
    exports.alias = () => { const F = Function; return new F(${imp('a-alias')}); };
    exports.sequence = () => (0, Function)(${imp('a-sequence')});
    exports.made = function () {};
    exports.bound = Function.bind(null);
    exports.Callable = class extends Function { constructor(s) { super(s); } };
    exports.storedBind = () => { const B = Function.bind(null); return B(${imp('a-stored-bind')}); };
    exports.reflectAlias = () => { const { apply } = Reflect; return apply(Function, null, [${imp('a-reflect-alias')}]); };
    exports.computedMember = () => Function['call'](null, ${imp('a-computed')});
    exports.composition = () => Function.call.call(Function, null, ${imp('a-composition')});
    exports.withTarget = (O) => Reflect.construct(Function, [${imp('a-target')}], O);
  `,
  'a/mod.mjs': 'export const F = Function;\n',
  'a/eval.mjs': `
    const body = ${imp('am-eval')};
    export const viaEval = () => eval('new Function(' + JSON.stringify(body) + ')');
  `,
  'reads-global.cjs': 'module.exports = Function === globalThis.Function;\n',
  'reads-global.mjs': 'export default Function === globalThis.Function;\n',
  'main.cjs': `
    let n = 0;
    const src = () => "return import('./x.mjs').then((m) => m.default) // " + n++;
    const row = (k, f) => Promise.resolve().then(f).then(
      (v) => [k, v],
      (e) => [k, 'ERR ' + (e && (e.feature || e.code || e.name))],
    );
    exports.run = async () => {
      const a = require('./a/mod.cjs');
      const m = await import('./a/mod.mjs');
      return Promise.all([
        row('passedHere', () => new a.F(src())()),
        row('ownPassedToA', () => a.buildWith(Function, src())()),
        row('aliasInA', () => a.alias()()),
        row('sequenceInA', () => a.sequence()()),
        row('esmPassedHere', () => new m.F(src())()),
        row('boundInA', () => a.bound(src())()),
        row('subclassInA', () => new a.Callable(src())()),
        row('esmDirectEvalInA', () => import('./a/eval.mjs').then((e) => e.viaEval()())),
        row('storedBindInA', () => a.storedBind()()),
        row('reflectAliasInA', () => a.reflectAlias()()),
        row('computedMemberInA', () => a.computedMember()()),
        row('compositionInA', () => a.composition()()),
        row('newTargetProto', () => { class O {} return Object.getPrototypeOf(a.withTarget(O)) === O.prototype; }),
        row('functionToString', () => String(Function)),
        row('vmFunction', () => require('node:vm').runInThisContext('Function') === Function),
        row('foreignConstructor', () => a.made.constructor === Function),
        row('ownConstructor', () => (function () {}).constructor === Function),
        row('protoConstructor', () => Function.prototype.constructor === Function),
        row('bodyFunction', () => new Function('return Function')() === Function),
        row('asyncProto', () => Object.getPrototypeOf(Object.getPrototypeOf(async () => {}).constructor) === Function),
        row('readsGlobalCjs', () => require('./reads-global.cjs')),
        row('readsGlobalEsm', () => import('./reads-global.mjs').then((r) => r.default)),
      ]);
    };
  `,
};

const RUN = "require('./main.cjs').run().then((r) => console.log(JSON.stringify(r)))";

function inNode(): unknown {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rifty-function-identity-')));
  try {
    for (const [rel, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const r = spawnSync(process.execPath, ['-e', RUN], { cwd: dir, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    return JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inRifty(): Promise<unknown> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture(Object.fromEntries(Object.entries(FILES).map(([k, v]) => [`/w/${k}`, v])));
  const loader = createModuleLoader(vfs);
  const main = loader.require('/w/main.cjs', '/w/entry.cjs') as { run(): Promise<unknown> };
  return main.run();
}

const PASSED = 'ERR module-loader.function-constructor-passed';

describe('Function identity and import() base: declared gaps vs live Node', () => {
  it('import() through passed/aliased constructors rejects where Node resolves; host-constructor identity differs', async () => {
    const node = Object.fromEntries(inNode() as [string, unknown][]);
    const rifty = Object.fromEntries((await inRifty()) as [string, unknown][]);
    // Node: the base is the module whose code calls the constructor.
    expect(node).toEqual({
      passedHere: 'main-dir',
      ownPassedToA: 'a-dir',
      aliasInA: 'a-dir',
      sequenceInA: 'a-dir',
      esmPassedHere: 'main-dir',
      boundInA: 'main-dir',
      subclassInA: 'a-dir',
      esmDirectEvalInA: 'a-dir',
      storedBindInA: 'a-dir',
      reflectAliasInA: 'a-dir',
      computedMemberInA: 'a-dir',
      compositionInA: 'a-dir',
      newTargetProto: true,
      functionToString: 'function Function() { [native code] }',
      vmFunction: true,
      foreignConstructor: true,
      ownConstructor: true,
      protoConstructor: true,
      bodyFunction: true,
      asyncProto: true,
      readsGlobalCjs: true,
      readsGlobalEsm: true,
    });
    expect(rifty).toEqual({
      // backlog runtime-js/function-constructor-passed-import-base (ADR-0171 §Corrections
      // 2026-12-07, decision H): a construct call in `a` reaching `Function` through a followed
      // value equalled Node at main (`aliasInA` … `reflectAliasInA`); passed values and a stored
      // `bind` called elsewhere were silently wrong there.
      passedHere: PASSED,
      ownPassedToA: PASSED,
      aliasInA: PASSED,
      sequenceInA: PASSED,
      esmPassedHere: PASSED,
      boundInA: PASSED,
      subclassInA: PASSED,
      esmDirectEvalInA: PASSED,
      storedBindInA: PASSED,
      reflectAliasInA: PASSED,
      // Not a `ROUTED_FORMS` shape (a computed member, a composition): the same loud ceiling.
      computedMemberInA: PASSED,
      compositionInA: PASSED,
      // backlog runtime-js/function-routed-construct-new-target.
      newTargetProto: false,
      // backlog runtime-js/function-host-constructor-identity.
      foreignConstructor: false,
      ownConstructor: false,
      protoConstructor: false,
      bodyFunction: false,
      asyncProto: false,
      vmFunction: false,
      functionToString: 'function () { [native code] }',
      // backlog runtime-js/cjs-global-function-assignment.
      readsGlobalCjs: 'ERR module-loader.cjs-global-function-assignment',
      readsGlobalEsm: 'ERR module-loader.esm-global-function-assignment',
    });
  });

  it('a module that only reads globalThis.Function is told it reads, not assigns', async () => {
    const vfs = new MemoryFsSync();
    vfs.loadFixture({
      '/r.cjs': FILES['reads-global.cjs'] ?? '',
      '/r.mjs': FILES['reads-global.mjs'] ?? '',
    });
    const loader = createModuleLoader(vfs);
    const reads = expect.stringMatching(/reads the global Function property/);
    expect(() => loader.require('/r.cjs', '/entry.cjs')).toThrow(
      expect.objectContaining({ message: reads }),
    );
    await expect(loader.import('/r.mjs', '/entry.mjs')).rejects.toThrow(
      expect.objectContaining({ message: reads }),
    );
  });
});
