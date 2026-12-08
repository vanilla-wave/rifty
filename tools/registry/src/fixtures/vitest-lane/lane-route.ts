import { dirname, join } from 'node:path';
import { type LocalRegistry, startRegistryServer } from '../../registry-server.ts';

/** The real lock-lane route, no gate locks; refusals go to this lane's log, the cache beside it. */
export function laneRoute(): Promise<LocalRegistry> {
  const log = process.env.RIFTY_REGISTRY_REFUSALS;
  if (log === undefined) throw new Error('fixture lane needs RIFTY_REGISTRY_REFUSALS');
  return startRegistryServer(
    {
      RIFTY_REGISTRY: 'lock',
      RIFTY_REGISTRY_UPSTREAM: 'http://127.0.0.1:9/',
      RIFTY_REGISTRY_REFUSALS: log,
    },
    { lockRoots: [], cacheDir: join(dirname(log), 'cache') },
  );
}
