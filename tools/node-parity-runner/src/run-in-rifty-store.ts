/**
 * The store a case's fs calls read: the memory store, or (`RunInRiftyOptions.opfsStore`) rifty's
 * OPFS-backed one in its `replica` layout (the one that keeps links and modes), as a Worker realm
 * builds it. Node has no OPFS: the browser's handles are stubs that refuse and the replica's
 * commits are taken by a sink, so persistence is not under test (browser-unit
 * `replica-persistence.spec.ts` is) — the store's sync mirror, which every fs call walks, is.
 */
import { OpfsFsSync } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';

const refused = (): Promise<never> => Promise.reject(new Error('no OPFS in Node'));

export function caseStore(opfs: boolean | undefined): MemoryFsSync | OpfsFsSync {
  if (!opfs) return new MemoryFsSync();
  const root = {
    kind: 'directory',
    name: '',
    isSameEntry: () => Promise.resolve(false),
    getFileHandle: refused,
    getDirectoryHandle: refused,
    removeEntry: refused,
    resolve: () => Promise.resolve([]),
    entries: () => {
      throw new Error('no OPFS in Node');
    },
  } as unknown as FileSystemDirectoryHandle;
  // `OpfsFsSync.isSupported` reads the realm (a Worker with sync-access file handles): Node is
  // not one, so that reading is supplied for the construction.
  const admits = Object.getOwnPropertyDescriptor(OpfsFsSync, 'isSupported');
  Object.defineProperty(OpfsFsSync, 'isSupported', { configurable: true, value: () => true });
  try {
    return new OpfsFsSync(
      root,
      { readFile: refused, writeFile: refused, rm: refused },
      {
        replica: {
          assertWritable: () => {},
          commit: () => Promise.resolve({ base: false }),
          closeAfter: () => {},
        },
      },
    );
  } finally {
    if (admits) Object.defineProperty(OpfsFsSync, 'isSupported', admits);
  }
}
