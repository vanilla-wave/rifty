/// <reference lib="webworker" />
import { installOpfsFs, linkView } from '@riftydev/vfs/internal';

declare const self: DedicatedWorkerGlobalScope;

// A root write on a real OPFS store, open then closed: the store's own answer, and the link view's.
async function run() {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(
    crypto.randomUUID(),
    { create: true },
  );
  const { fsSync } = await installOpfsFs(root, { layout: 'replica' });
  const rows: string[][] = [];
  const write = (state: string) => {
    for (const [surface, fs] of [
      ['store', fsSync],
      ['view', linkView(fsSync)],
    ] as const)
      for (const path of ['/', '/child']) {
        try {
          fs.writeFileSync(path, new Uint8Array([1]));
          rows.push([state, surface, path, 'ok']);
        } catch (error) {
          rows.push([state, surface, path, (error as { code?: string }).code ?? String(error)]);
        }
      }
  };
  write('open');
  fsSync.closeAll();
  write('closed');
  return rows;
}

self.onmessage = () => {
  run().then(
    (result) => self.postMessage({ result }),
    (error) => self.postMessage({ error: String(error) }),
  );
};
