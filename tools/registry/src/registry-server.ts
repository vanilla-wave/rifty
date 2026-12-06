/**
 * The `/npm-registry` route as a standalone local registry, for Node-side
 * tests that run a real package manager (ADR-0586): pass `url` as `--registry`.
 */
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type PrepareOverrides, prepareRoute } from './prepare-route.ts';

export interface LocalRegistry {
  /** `http://127.0.0.1:<port>/` */
  readonly url: string;
  close(): Promise<void>;
}

export async function startRegistryServer(
  env: NodeJS.ProcessEnv = process.env,
  overrides: PrepareOverrides = {},
): Promise<LocalRegistry> {
  const { route } = await prepareRoute(env, overrides);
  const server: Server = createServer(route);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
