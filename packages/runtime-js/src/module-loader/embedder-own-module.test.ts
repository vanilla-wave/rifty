// An embedder's own module (a name with `:`, `rifty:host` of the isolate host, ADR-0591): `require`
// and every ES module form reach it by the builtin path, unchanged once the isolate host has an ES
// module loader (PR #664); a `node:` specifier never does, and Node's builtin lists never name it.
import { registerBuiltin } from '@riftydev/io';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { builtinModules, isBuiltin } from '../builtins/module.ts';
import { createModuleLoader } from './loader.ts';

const NAME = 'rifty:test-own-module';

function setup() {
  const own = Object.freeze(Object.assign(Object.create(null), { name: () => 'called' }));
  registerBuiltin(NAME, () => own);
  const vfs = new MemoryFsSync();
  vfs.loadFixture({
    '/workspace/forms.mjs': `
import host from '${NAME}';
import { name } from '${NAME}';
export const forms = () => import('${NAME}').then((ns) => [host.name(), name(), ns.name === name, ns.default === host]);
`,
  });
  return { own, loader: createModuleLoader(vfs, { cwd: '/workspace' }) };
}

describe("an embedder's own module", () => {
  it('require, default and named import, import(): the same module', async () => {
    const { own, loader } = setup();
    expect(loader.require(NAME, '/workspace/main.js')).toBe(own);
    const ns = (await loader.import('/workspace/forms.mjs', '/workspace/main.js')) as {
      forms: () => Promise<unknown[]>;
    };
    expect(await ns.forms()).toEqual(['called', 'called', true, true]);
  });

  it('is no Node builtin: not under node:, not listed, isBuiltin false', () => {
    const { loader } = setup();
    expect(() => loader.require(`node:${NAME}`, '/workspace/main.js')).toThrow(
      expect.objectContaining({ code: 'MODULE_NOT_FOUND' }),
    );
    expect(builtinModules()).not.toContain(NAME);
    expect(isBuiltin(NAME)).toBe(false);
    expect(isBuiltin(`node:${NAME}`)).toBe(false);
  });
});
