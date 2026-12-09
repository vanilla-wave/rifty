/**
 * `createRpcFsSync` over the real owner `fs.*` handlers on a real store holding links (ADR-0596):
 * the owner hands links back unresolved, the worker's FsSync follows them. Only the SAB ring is
 * skipped (`SyncRpcDispatcher.dispatch` in-process). Layout + expected TS2322 = real tsc 5.9.3
 * (see ../symlinks.test.ts).
 */
import { SyncRpcDispatcher } from '@riftydev/kernel';
import { installRuntimeJsFsHandlers } from '@riftydev/runtime-js';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createTsLanguageService } from '../service.ts';
import { writeRealWorkspaceTypeScript } from '../test-workspace-typescript.ts';
import { createRpcFsSync } from './host-fs-rpc.ts';

const enc = new TextEncoder();
const PNPM = '/proj/node_modules/.pnpm';

describe('createRpcFsSync over a store with links', () => {
  it('follows links the owner hands back: a pnpm project type-checks as tsc', async () => {
    const { fsSync: store } = createMemoryFs();
    const write = (path: string, text: string): void => {
      store.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
      store.writeFileSync(path, enc.encode(text));
    };
    for (const [name, dts] of [
      ['baz', 'export type Baz = number;\n'],
      ['bar', "import type { Baz } from 'baz';\nexport declare function make(): Baz;\n"],
    ] as const) {
      const dir = `${PNPM}/${name}@1.0.0/node_modules/${name}`;
      write(`${dir}/package.json`, JSON.stringify({ name, types: 'index.d.ts' }));
      write(`${dir}/index.d.ts`, dts);
    }
    store.symlinkSync('../../baz@1.0.0/node_modules/baz', `${PNPM}/bar@1.0.0/node_modules/baz`);
    store.symlinkSync('.pnpm/bar@1.0.0/node_modules/bar', '/proj/node_modules/bar');
    writeRealWorkspaceTypeScript(store, `${PNPM}/typescript@5.9.3`);
    store.symlinkSync(
      '.pnpm/typescript@5.9.3/node_modules/typescript',
      '/proj/node_modules/typescript',
    );
    write(
      '/proj/tsconfig.json',
      JSON.stringify({
        compilerOptions: { module: 'esnext', moduleResolution: 'bundler', noEmit: true },
        files: ['b.ts'],
      }),
    );
    write('/proj/b.ts', "import { make } from 'bar';\nconst n: string = make();\nexport { n };\n");

    const dispatcher = new SyncRpcDispatcher();
    installRuntimeJsFsHandlers(dispatcher, () => store);
    const fs = createRpcFsSync(
      (method, payload) => dispatcher.dispatch({ method, payload }),
      (method, payload) => dispatcher.dispatch({ binary: true, method, payload }),
    );
    expect(fs.realpathSync('/proj/node_modules/bar/index.d.ts')).toBe(
      `${PNPM}/bar@1.0.0/node_modules/bar/index.d.ts`,
    );
    const svc = await createTsLanguageService({ fsSync: fs, projectRoot: '/proj' });
    expect(svc.getSemanticDiagnostics('/proj/b.ts').map((d) => d.code)).toEqual([2322]);
  });
});
