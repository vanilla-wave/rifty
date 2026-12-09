/**
 * `OpfsFsSync.syncFile` (fsync, ADR-0576 correction 2026-12-09) never reports success before the bytes are in the
 * store's persistence: it waits for every op before it, a failed drain for the file (or a directory above it) is
 * `EIO`, and what a reload reads after it resolved is the bytes. Both layouts: `files` (a write-through per op,
 * `PairedAsyncSurface`) and `replica` (batches committed as images). The OPFS native side is the absent browser
 * API: here a sink that keeps what was persisted, the "disk" a reload starts from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistOperation } from './opfs-drain-scheduler.ts';
import type { ReplicaImage, ReplicaPersistence, ReplicaRecord } from './opfs-replica-types.ts';
import { OpfsFsSync, type PairedAsyncSurface } from './opfs-sync.ts';

function root(): FileSystemDirectoryHandle {
  const refuse = () => Promise.reject(new Error('no native handle in this test'));
  return {
    kind: 'directory',
    name: '',
    isSameEntry: () => Promise.resolve(false),
    getFileHandle: refuse,
    getDirectoryHandle: refuse,
    removeEntry: refuse,
    resolve: () => Promise.resolve([]),
    entries: () => {
      throw new Error('no native handle in this test');
    },
  } as unknown as FileSystemDirectoryHandle;
}

interface Gate {
  readonly promise: Promise<void>;
  open(): void;
  fail(error: Error): void;
}
function gate(): Gate {
  let open!: () => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    open = res;
    fail = rej;
  });
  return { promise, open, fail };
}

/** `files` layout: each write-through lands in `disk` when its gate opens (or fails). */
function filesDisk() {
  const disk = new Map<string, number[]>();
  const gates: Gate[] = [];
  const surface: PairedAsyncSurface = {
    readFile: (path) => Promise.resolve(Uint8Array.from(disk.get(path) ?? [])),
    writeFile: async (path, data) => {
      const g = gate();
      gates.push(g);
      const bytes = Array.from(data);
      await g.promise;
      disk.set(path, bytes);
    },
    rm: () => Promise.resolve(),
  };
  return { disk, gates, surface };
}

/** `replica` layout: each committed batch's images land in `disk`; a commit waits for its gate. */
function replicaDisk() {
  const disk = new Map<string, ReplicaImage>();
  const gates: Gate[] = [];
  const commits: string[][] = [];
  const sink: ReplicaPersistence = {
    assertWritable: () => {},
    commit: async (_ops: readonly PersistOperation[], records: readonly ReplicaRecord[]) => {
      const g = gate();
      gates.push(g);
      commits.push(records.map((r) => r.path));
      await g.promise;
      for (const r of records) {
        if (r.kind === 'delete') disk.delete(r.path);
        else disk.set(r.path, r);
      }
      return { base: false };
    },
    closeAfter: () => {},
  };
  const surface: PairedAsyncSurface = {
    readFile: () => Promise.reject(new Error('replica reads its image')),
    writeFile: () => Promise.reject(new Error('replica writes its image')),
    rm: () => Promise.reject(new Error('replica writes its image')),
  };
  return { disk, gates, commits, sink, surface };
}

/** The `i`-th persist's gate, once that persist started. */
async function nth(gates: Gate[], i: number): Promise<Gate> {
  for (let turn = 0; gates[i] === undefined; turn++) {
    if (turn > 200) throw new Error(`persist ${i} never started`);
    await new Promise((r) => setTimeout(r, 0));
  }
  return gates[i] as Gate;
}

const states = new WeakMap<Promise<unknown>, { value: string }>();
/**
 * `p`'s state once the store ran out of work it can do without a gate: the drain moves on promises and zero-delay
 * turns only (its one timer is the 30 s report timeout), so 50 zero-delay turns are past it, on any machine.
 */
async function settled(p: Promise<unknown>): Promise<string> {
  let state = states.get(p);
  if (state === undefined) {
    const s = { value: 'pending' };
    p.then(
      () => {
        s.value = 'resolved';
      },
      (e: { code?: string; message?: string }) => {
        s.value = `rejected ${e.code} ${e.message}`;
      },
    );
    states.set(p, s);
    state = s;
  }
  for (let turn = 0; turn < 50 && state.value === 'pending'; turn++)
    await new Promise((r) => setTimeout(r, 0));
  return state.value;
}

describe('OpfsFsSync.syncFile, files layout', () => {
  beforeEach(() => vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());

  it('waits for the write-through; after it resolves the disk holds the bytes', async () => {
    const { disk, gates, surface } = filesDisk();
    const fs = new OpfsFsSync(root(), surface);
    fs.writeFileSync('/f', new Uint8Array([1, 2]));
    fs.writeFileRangeSync('/f', new Uint8Array([3]), null);
    const sync = fs.syncFile('/f');
    expect(await settled(sync)).toBe('pending');
    for (let i = 0; (await settled(sync)) === 'pending'; i++) (await nth(gates, i)).open();
    expect(await settled(sync)).toBe('resolved');
    expect(disk.get('/f')).toEqual([1, 2, 3]);
  });

  it('a failed write-through of the file is EIO; a later persisted write heals it', async () => {
    const { gates, surface } = filesDisk();
    const fs = new OpfsFsSync(root(), surface);
    fs.writeFileSync('/f', new Uint8Array([1]));
    const sync = fs.syncFile('/f');
    (await nth(gates, 0)).fail(new Error('QuotaExceededError'));
    expect(await settled(sync)).toBe("rejected EIO EIO: i/o error, fsync '/f'");
    fs.writeFileRangeSync('/f', new Uint8Array([2]), null);
    const again = fs.syncFile('/f');
    (await nth(gates, 1)).open();
    expect(await settled(again)).toBe('resolved');
  });

  it('a failure of another file is not this file’s', async () => {
    const { gates, surface } = filesDisk();
    const fs = new OpfsFsSync(root(), surface);
    fs.writeFileSync('/a', new Uint8Array([1]));
    fs.writeFileSync('/b', new Uint8Array([2]));
    const sync = fs.syncFile('/b');
    (await nth(gates, 0)).fail(new Error('QuotaExceededError'));
    (await nth(gates, 1)).open();
    expect(await settled(sync)).toBe('resolved');
  });

  it('writes after the fsync are not waited for', async () => {
    const { gates, surface } = filesDisk();
    const fs = new OpfsFsSync(root(), surface);
    fs.writeFileSync('/f', new Uint8Array([1]));
    const sync = fs.syncFile('/f');
    fs.writeFileRangeSync('/f', new Uint8Array([2]), null);
    (await nth(gates, 0)).open();
    expect(await settled(sync)).toBe('resolved');
  });
});

describe('OpfsFsSync.syncFile, replica layout', () => {
  beforeEach(() => vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());

  it('waits for the commit holding the write; a reload from the committed images reads the bytes', async () => {
    const { disk, gates, sink, surface } = replicaDisk();
    const fs = new OpfsFsSync(root(), surface, { replica: sink });
    fs.writeFileSync('/f', new Uint8Array([1, 2]));
    fs.writeFileRangeSync('/f', new Uint8Array([3]), null);
    const sync = fs.syncFile('/f');
    expect(await settled(sync)).toBe('pending');
    for (let i = 0; (await settled(sync)) === 'pending'; i++) (await nth(gates, i)).open();
    expect(await settled(sync)).toBe('resolved');
    const reload = new OpfsFsSync(root(), surface, {
      replica: replicaDisk().sink,
      initialImage: [...disk.values()],
    });
    expect(Array.from(reload.readFileBytesSync('/f'))).toEqual([1, 2, 3]);
  });

  it('a failed commit is EIO; the disk keeps the state before it, never a part of the batch', async () => {
    const { disk, gates, sink, surface } = replicaDisk();
    const fs = new OpfsFsSync(root(), surface, { replica: sink });
    fs.writeFileSync('/f', new Uint8Array([1]));
    const first = fs.syncFile('/f');
    (await nth(gates, 0)).open();
    expect(await settled(first)).toBe('resolved');
    fs.writeFileRangeSync('/f', new Uint8Array([2]), null);
    fs.writeFileRangeSync('/f', new Uint8Array([3]), null);
    const second = fs.syncFile('/f');
    await settled(second);
    (await nth(gates, 1)).fail(new Error('QuotaExceededError'));
    expect(await settled(second)).toBe("rejected EIO EIO: i/o error, fsync '/f'");
    const image = disk.get('/f');
    expect(image?.kind === 'file' ? Array.from(image.bytes) : image).toEqual([1]);
  });

  it('a crash between two writes of one batch: a reload reads the last commit, all or none of the batch', async () => {
    const { disk, gates, commits, sink, surface } = replicaDisk();
    const fs = new OpfsFsSync(root(), surface, { replica: sink });
    fs.writeFileSync('/f', new Uint8Array([1]));
    const synced = fs.syncFile('/f');
    (await nth(gates, 0)).open();
    await synced;
    fs.writeFileRangeSync('/f', new Uint8Array([2]), null);
    fs.writeFileRangeSync('/f', new Uint8Array([3]), 0);
    await settled(fs.syncFile('/f'));
    // The page is gone before the second commit lands: its gate never opens.
    expect(commits.length).toBe(2);
    const reload = new OpfsFsSync(root(), surface, {
      replica: replicaDisk().sink,
      initialImage: [...disk.values()],
    });
    expect(Array.from(reload.readFileBytesSync('/f'))).toEqual([1]);
    // Had it landed: both writes, never the second over the first's absence.
    (await nth(gates, 1)).open();
    await new Promise((r) => setTimeout(r, 0));
    const image = disk.get('/f');
    expect(image?.kind === 'file' ? Array.from(image.bytes) : image).toEqual([3, 2]);
  });
});
