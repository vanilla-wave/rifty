import { setRuntimeWorkerFsComposition } from '@riftydev/runtime-js/internal';
import { setSyncMirror } from '@riftydev/vfs/internal';
import { SyncMirrorVfs } from '../glue/sync-mirror-vfs.ts';
import { createNoCoiInstallContext } from './no-coi-install-context.ts';
import { createNoCoiProjectFs } from './no-coi-project-fs.ts';

const TOOLCHAIN_REALM = Symbol.for('rifty.runtime-js.sandbox-toolchain.v1');
if (!(TOOLCHAIN_REALM in globalThis)) {
  Object.defineProperty(globalThis, TOOLCHAIN_REALM, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });
}

let installContext!: ReturnType<typeof createNoCoiInstallContext>;
let projectContext!: ReturnType<typeof createNoCoiProjectFs>;

setRuntimeWorkerFsComposition(() => {
  installContext = createNoCoiInstallContext();
  projectContext = createNoCoiProjectFs(installContext.fs, { innerDetachesReads: true });
  setSyncMirror(projectContext.fs, { async: new SyncMirrorVfs() });
});

export function getNoCoiOwnerContexts(): {
  readonly installContext: ReturnType<typeof createNoCoiInstallContext>;
  readonly projectContext: ReturnType<typeof createNoCoiProjectFs>;
} {
  return { installContext, projectContext };
}
