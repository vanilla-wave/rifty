/**
 * Owner-side `fs.*` sync-RPC handlers (ADR-0150): supervised child CLIs read
 * the single owned store over sync-RPC; owner stays a free async supervisor.
 * Mirror of
 * `installRuntimeJsExecSyncHandler`: register handlers on the kernel dispatcher
 * that read/write the owner's `syncMirror()` so a supervised child reads the
 * one owned store. Reads reply with raw bytes (binary frame); writes accept
 * base64 (JSON request frame). Both chunk under the 1 MiB ring.
 */

import type { SyncRpcDispatcher } from '@riftydev/kernel';
import {
  type FsSync,
  type VfsDirent,
  type VfsMutationGuard,
  type VfsMutationIntent,
  guardVfsMutations,
} from '@riftydev/vfs';
import { linkStore } from '@riftydev/vfs/internal';
import {
  FS_METHODS,
  type FsStatShape,
  base64ToBytes,
  decodeFsPathRequest,
  decodeFsReadRangeRequest,
  decodeFsWriteRangeRequest,
} from './fs-rpc-protocol.ts';
import { readFileHeadReplyOf } from './sync-rpc-fs.ts';

export type VfsAccessor = () => FsSync;

type Req = Record<string, unknown>;
const str = (r: Req, k: string): string => {
  const v = r[k];
  if (typeof v !== 'string') throw new TypeError(`fs handler: ${k} must be a string`);
  return v;
};
const num = (r: Req, k: string): number => {
  const v = r[k];
  if (typeof v !== 'number') throw new TypeError(`fs handler: ${k} must be a number`);
  return v;
};
/** An optional create mode. */
const modeOf = (r: Req): number | undefined => {
  const v = r.mode;
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number') throw new TypeError('fs handler: mode must be a number');
  return v;
};
const obj = (v: unknown): Req => {
  if (typeof v !== 'object' || v === null)
    throw new TypeError('fs handler: payload must be an object');
  return v as Req;
};

function applyMutation(
  guard: VfsMutationGuard | undefined,
  intent: VfsMutationIntent,
  apply: () => void,
): null | Promise<null> {
  return guardVfsMutations(guard, [intent], () => {
    apply();
    return null;
  });
}

/**
 * Register all `fs.*` sync-RPC handlers on `dispatcher`. The `getVfs` accessor
 * is called per-request so the owner can swap the mirror after boot without
 * re-registering. `mutationGuard` lets the host serialize writes with its own
 * policy; it receives the shared path-only intent and the real handler body.
 * TSDoc mirrors `FsSync` — see `@riftydev/vfs` for contracts.
 */
export function installRuntimeJsFsHandlers(
  dispatcher: SyncRpcDispatcher,
  realmVfs: VfsAccessor,
  mutationGuard?: VfsMutationGuard,
): void {
  // The store, links unresolved: the caller's realm follows them in its own namespace (ADR-0596).
  const getVfs = (): FsSync => linkStore(realmVfs());
  dispatcher.register(FS_METHODS.exists, (p) => getVfs().existsSync(str(obj(p), 'path')), {
    decodeBinaryRequest: decodeFsPathRequest,
  });
  dispatcher.register(
    FS_METHODS.stat,
    (p) => getVfs().statSync(str(obj(p), 'path')) as FsStatShape,
    { decodeBinaryRequest: decodeFsPathRequest },
  );
  dispatcher.register(
    FS_METHODS.statOrNull,
    (p) => getVfs().statSyncOrNull(str(obj(p), 'path')) as FsStatShape | null,
    { decodeBinaryRequest: decodeFsPathRequest },
  );
  dispatcher.register(FS_METHODS.readdir, (p): VfsDirent[] => [
    ...getVfs().readdirSync(str(obj(p), 'path')),
  ]);

  // One current owner read carries total size + first chunk (ADR-0365). A relay
  // (nested Worker's dispatcher) forwards the request as-is: one upstream request.
  dispatcher.register(
    FS_METHODS.readFileHead,
    (p): Uint8Array => readFileHeadReplyOf(getVfs(), str(obj(p), 'path')),
    { decodeBinaryRequest: decodeFsPathRequest },
  );

  // Binary reply: one positional read of the current file (ADR-0576); a relay's
  // SyncRpcFsSync forwards it as one upstream exchange.
  dispatcher.register(
    FS_METHODS.readChunk,
    (p): Uint8Array => {
      const r = obj(p);
      return getVfs().readFileRangeSync(str(r, 'path'), num(r, 'offset'), num(r, 'length'));
    },
    { decodeBinaryRequest: decodeFsReadRangeRequest },
  );

  // Write: truncate creates/replaces; later chunks append their bytes alone (ADR-0576 §2).
  // TODO(backlog: perf/fs-rpc-chunk-perf) — base64 inflation
  dispatcher.register(FS_METHODS.writeChunk, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const incoming = base64ToBytes(str(r, 'b64'));
    const truncate = r.truncate === true;
    const mode = modeOf(r);
    return applyMutation(mutationGuard, { kind: 'write', path }, () => {
      const vfs = getVfs();
      if (truncate) {
        vfs.writeFileSync(path, incoming, mode);
      } else if (vfs.existsSync(path)) {
        vfs.writeFileRangeSync(path, incoming, null);
      } else {
        vfs.writeFileSync(path, incoming, mode);
      }
    });
  });

  // ADR-0576 §2: one positional store call per exchange; replies the offset after the bytes.
  dispatcher.register(
    FS_METHODS.writeRange,
    (p): number | Promise<number> => {
      const { path, position, data } = p as ReturnType<typeof decodeFsWriteRangeRequest>;
      return guardVfsMutations(mutationGuard, [{ kind: 'write', path }], () =>
        getVfs().writeFileRangeSync(path, data, position),
      );
    },
    { decodeBinaryRequest: decodeFsWriteRangeRequest },
  );

  // `fsync`: the caller blocks until the store's durability promise settles (a rejection is its error).
  dispatcher.register(
    FS_METHODS.fsync,
    async (p): Promise<null> => {
      await getVfs().syncFile(str(obj(p), 'path'));
      return null;
    },
    { decodeBinaryRequest: decodeFsPathRequest },
  );

  dispatcher.register(FS_METHODS.mkdir, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const recursive = r.recursive === true;
    const mode = modeOf(r);
    return applyMutation(mutationGuard, { kind: 'mkdir', path }, () => {
      getVfs().mkdirSync(path, { recursive, mode });
    });
  });
  dispatcher.register(FS_METHODS.rm, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const recursive = r.recursive === true;
    const force = r.force === true;
    return applyMutation(mutationGuard, { kind: 'rm', path }, () => {
      getVfs().rmSync(path, { recursive, force });
    });
  });
  dispatcher.register(FS_METHODS.rename, (p): null | Promise<null> => {
    const r = obj(p);
    const sourcePath = str(r, 'src');
    const targetPath = str(r, 'dst');
    return applyMutation(mutationGuard, { kind: 'rename', sourcePath, targetPath }, () => {
      getVfs().renameSync(sourcePath, targetPath);
    });
  });
  dispatcher.register(FS_METHODS.utimes, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const atimeMs = num(r, 'atimeMs');
    const mtimeMs = num(r, 'mtimeMs');
    return applyMutation(mutationGuard, { kind: 'utimes', path }, () => {
      getVfs().utimes(path, atimeMs, mtimeMs);
    });
  });
  dispatcher.register(FS_METHODS.copyFile, (p): null | Promise<null> => {
    const r = obj(p);
    const sourcePath = str(r, 'src');
    const targetPath = str(r, 'dst');
    return applyMutation(mutationGuard, { kind: 'copy', sourcePath, targetPath }, () => {
      getVfs().copyFileSync(sourcePath, targetPath);
    });
  });
  dispatcher.register(FS_METHODS.cp, (p): null | Promise<null> => {
    const r = obj(p);
    const sourcePath = str(r, 'src');
    const targetPath = str(r, 'dst');
    const recursive = r.recursive === true;
    return applyMutation(mutationGuard, { kind: 'copy', sourcePath, targetPath }, () => {
      getVfs().cpSync(sourcePath, targetPath, { recursive });
    });
  });
  dispatcher.register(
    FS_METHODS.lstat,
    (p) => getVfs().lstatSync(str(obj(p), 'path')) as FsStatShape,
  );
  dispatcher.register(FS_METHODS.readlink, (p) => getVfs().readlinkSync(str(obj(p), 'path')));
  dispatcher.register(FS_METHODS.realpath, (p) => getVfs().realpathSync(str(obj(p), 'path')));
  dispatcher.register(FS_METHODS.symlink, (p): null | Promise<null> => {
    const r = obj(p);
    const target = str(r, 'target');
    const path = str(r, 'path');
    return applyMutation(mutationGuard, { kind: 'symlink', path }, () => {
      getVfs().symlinkSync(target, path);
    });
  });
  dispatcher.register(FS_METHODS.chmod, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const mode = num(r, 'mode');
    return applyMutation(mutationGuard, { kind: 'chmod', path }, () => {
      getVfs().chmodSync(path, mode);
    });
  });
  dispatcher.register(FS_METHODS.lutimes, (p): null | Promise<null> => {
    const r = obj(p);
    const path = str(r, 'path');
    const atimeMs = num(r, 'atimeMs');
    const mtimeMs = num(r, 'mtimeMs');
    return applyMutation(mutationGuard, { kind: 'utimes', path }, () => {
      getVfs().lutimesSync(path, atimeMs, mtimeMs);
    });
  });
}
