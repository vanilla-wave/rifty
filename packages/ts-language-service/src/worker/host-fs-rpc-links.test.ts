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
import { createRpcFsSync, guestMountsFromEnv } from './host-fs-rpc.ts';

const enc = new TextEncoder();
const PNPM = '/proj/node_modules/.pnpm';

describe('createRpcFsSync over a store with links', () => {
  // Boots the TypeScript language service: ~4 s on a loaded local box, past vitest's 5 s on CI.
  it(
    'follows links the owner hands back: a pnpm project type-checks as tsc',
    { timeout: 30_000 },
    async () => {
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
      write(
        '/proj/b.ts',
        "import { make } from 'bar';\nconst n: string = make();\nexport { n };\n",
      );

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
    },
  );

  it('reads a guest-written absolute target through the guest mounts it was written under', () => {
    const { fsSync: store } = createMemoryFs();
    store.mkdirSync('/c/tree', { recursive: true });
    store.mkdirSync('/c/guest/home/lib', { recursive: true });
    store.writeFileSync('/c/guest/home/lib/a.d.ts', enc.encode('RIGHT'));
    store.mkdirSync('/home/rifty/lib', { recursive: true });
    store.writeFileSync('/home/rifty/lib/a.d.ts', enc.encode('WRONG'));
    store.symlinkSync('/home/rifty/lib', '/c/tree/lib');
    store.mkdirSync('/c/tree/.rifty', { recursive: true });
    store.writeFileSync('/c/tree/.rifty/k.d.ts', enc.encode('OWNER'));
    store.symlinkSync('/home/project/.rifty/k.d.ts', '/c/tree/k.d.ts');
    const dispatcher = new SyncRpcDispatcher();
    installRuntimeJsFsHandlers(dispatcher, () => store);
    const mounts = guestMountsFromEnv({
      RIFTY_GUEST_MOUNTS: JSON.stringify([
        { guest: '/home/project', owner: '/c/tree', reserved: ['.rifty'] },
        { guest: '/home/rifty', owner: '/c/guest/home' },
      ]),
    });
    const fs = createRpcFsSync(
      (method, payload) => dispatcher.dispatch({ method, payload }),
      (method, payload) => dispatcher.dispatch({ binary: true, method, payload }),
      mounts,
    );
    expect(new TextDecoder().decode(fs.readFileBytesSync('/c/tree/lib/a.d.ts'))).toBe('RIGHT');
    expect(fs.existsSync('/c/tree/k.d.ts')).toBe(false); // the guest cannot see `.rifty`
    expect(guestMountsFromEnv({})).toBeUndefined();
    expect(() => guestMountsFromEnv({ RIFTY_GUEST_MOUNTS: '[{"guest":"x"}]' })).toThrow(
      'RIFTY_GUEST_MOUNTS',
    );
  });
});
