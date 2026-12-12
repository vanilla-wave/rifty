/**
 * Fault tests for `LinkResolvingFsSync` syscall operations (ADR-0596, `docs/process/rules/fault-classes.md`):
 * 1. Closed / failing store: every operation × every root shape (`/`, `//`, `/.`, `/..`, `/x/`) ×
 *    store errors (`EPERM`, `EIO`, `EDQUOT`, `ENOSPC`) preserves the store's own error — never
 *    replaced by the layer's `EISDIR`/`EBUSY`/`EINVAL`/`ENOTEMPTY`/`ENOTDIR`.
 * 2. Write-only persistence fault (`pathRefusal` gate): over a live `MemoryFsSync` holding links
 *    whose bodies name directories (`lfs -> f/`, `ldd -> ghost/`), a failing write (`EPERM`, `EIO`,
 *    `EDQUOT`, `ENOSPC`, `EROFS`, `EACCES`) stands untouched rather than running `#refuseCreate`.
 * 3. Root-walk cost invariant: non-root walks never make an extra `lstatSync('/')` call.
 */
import { describe, expect, it } from 'vitest';
import { VfsError } from './errors.ts';
import type { FsSync } from './fs-sync.ts';
import { MemoryFsSync } from './internal/index.ts';
import { LinkResolvingFsSync } from './links.ts';
import { askedPath } from './path.ts';
import type { VfsErrorCode } from './types.ts';

type StoreFault = VfsErrorCode | 'ENOSPC';
const ROOT_FAULTS: readonly StoreFault[] = ['EPERM', 'EIO', 'EDQUOT', 'ENOSPC'];
const WRITE_FAULTS: readonly StoreFault[] = ['EPERM', 'EIO', 'EDQUOT', 'ENOSPC', 'EROFS', 'EACCES'];
const ROOT_SHAPES = ['/', '//', '/.', '/..', '/x/'] as const;

function makeFault(code: StoreFault, path: string): Error {
  if (code === 'ENOSPC') {
    return Object.assign(new Error(`ENOSPC: no space left on device, '${path}'`), {
      code: 'ENOSPC',
      path,
    });
  }
  return new VfsError(code, path);
}

function closedStore(code: StoreFault): FsSync {
  const fail = (path = '/'): never => {
    throw makeFault(code, path);
  };
  return new Proxy({} as FsSync, {
    get: () => fail,
  });
}

function errorCode(fn: () => unknown): string {
  try {
    fn();
    return 'ok';
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
}

describe('LinkResolvingFsSync syscall operations: store fault preservation', () => {
  const ops: readonly {
    readonly name: string;
    readonly run: (v: LinkResolvingFsSync, s: string) => unknown;
  }[] = [
    {
      name: 'create',
      run: (v, s) =>
        v.create(askedPath(s, '/'), (entry) => v.store.writeFileSync(entry, new Uint8Array())),
    },
    {
      name: 'create(exclusive)',
      run: (v, s) =>
        v.create(
          askedPath(s, '/'),
          (entry) => v.store.writeFileSync(entry, new Uint8Array()),
          true,
        ),
    },
    { name: 'lookup(follow)', run: (v, s) => v.lookup(askedPath(s, '/'), true) },
    { name: 'lookup(nofollow)', run: (v, s) => v.lookup(askedPath(s, '/'), false) },
    { name: 'unlink', run: (v, s) => v.unlink(askedPath(s, '/')) },
    { name: 'rmdir', run: (v, s) => v.rmdir(askedPath(s, '/')) },
    {
      name: 'rename(from=shape)',
      run: (v, s) => v.rename(askedPath(s, '/'), askedPath('/ok', '/')),
    },
    { name: 'rename(to=shape)', run: (v, s) => v.rename(askedPath('/ok', '/'), askedPath(s, '/')) },
    {
      name: 'makeParents',
      run: (v, s) => v.makeParents(askedPath(s, '/'), (dir) => v.store.mkdirSync(dir, {})),
    },
    { name: 'writeFileSync', run: (v, s) => v.writeFileSync(s, new Uint8Array()) },
  ];

  for (const fault of ROOT_FAULTS) {
    for (const shape of ROOT_SHAPES) {
      for (const op of ops) {
        it(`${fault} ${shape} ${op.name}`, () => {
          const view = new LinkResolvingFsSync(closedStore(fault));
          expect(errorCode(() => op.run(view, shape))).toBe(fault);
        });
      }
    }
  }

  for (const fault of WRITE_FAULTS) {
    for (const target of ['/lfs', '/ldd', '/', '/d/.', '/d/..']) {
      it(`create preserves write fault ${fault} on ${target} without masking as EISDIR`, () => {
        const backing = new MemoryFsSync();
        backing.mkdirSync('/d', {});
        backing.writeFileSync('/f', new TextEncoder().encode('F'));
        backing.symlinkSync('f/', '/lfs');
        backing.symlinkSync('ghost/', '/ldd');
        const store = new Proxy(backing, {
          get(obj, prop, receiver) {
            if (prop === 'writeFileSync') {
              return (p: string) => {
                throw makeFault(fault, p);
              };
            }
            const value = Reflect.get(obj, prop, receiver);
            return typeof value === 'function' ? value.bind(obj) : value;
          },
        });
        const view = new LinkResolvingFsSync(store);
        expect(
          errorCode(() =>
            view.create(askedPath(target, '/'), (entry) =>
              store.writeFileSync(entry, new Uint8Array()),
            ),
          ),
        ).toBe(fault);
      });
    }
  }

  it('non-root walks never make an extra lstatSync("/") call', () => {
    const backing = new MemoryFsSync();
    backing.mkdirSync('/d/sub', { recursive: true });
    backing.writeFileSync('/d/sub/f', new TextEncoder().encode('F'));
    const rootLstats: string[] = [];
    const store = new Proxy(backing, {
      get(obj, prop, receiver) {
        if (prop === 'lstatSync') {
          return (p: string) => {
            if (p === '/') rootLstats.push(p);
            return obj.lstatSync(p);
          };
        }
        const value = Reflect.get(obj, prop, receiver);
        return typeof value === 'function' ? value.bind(obj) : value;
      },
    });
    const view = new LinkResolvingFsSync(store);
    expect(view.canonical('/d/sub/f', true)).toBe('/d/sub/f');
    expect(view.canonical('/d/sub/f', false)).toBe('/d/sub/f');
    expect(view.canonical('/d/sub/.', true)).toBe('/d/sub');
    view.makeParents(askedPath('/d/sub/newfile', '/'), (dir) => {
      throw new Error(`unexpected mkdir ${dir}`);
    });
    expect(rootLstats).toEqual([]);
    // Root-only walk asks the store once.
    expect(view.canonical('/', true)).toBe('/');
    expect(rootLstats).toEqual(['/']);
  });
});
