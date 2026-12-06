/** Mounts the `/npm-registry` handler on Vite dev and preview servers (ADR-0584). */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { prepareRegistry } from './registry-config.ts';
import { createRegistryHandler } from './registry-handler.ts';

export const REGISTRY_ROUTE = '/npm-registry';

type Next = (error?: unknown) => void;
/** The slice of Vite's dev/preview server this plugin uses (tools/ carries no vite dependency). */
interface MiddlewareServer {
  readonly middlewares: {
    use(
      route: string,
      handle: (req: IncomingMessage, res: ServerResponse, next: Next) => void,
    ): unknown;
  };
}

/** Resolved at server start: a bad mode or a missing manifest fails the server, not a test. */
async function middleware(env: NodeJS.ProcessEnv) {
  const options = await prepareRegistry(env);
  console.log(`[rifty-registry] ${REGISTRY_ROUTE} serves ${options.mode}`);
  const handler = createRegistryHandler(options);
  return (req: IncomingMessage, res: ServerResponse, next: Next) =>
    void handler(req, res).catch(next);
}

export function riftyRegistry(env: NodeJS.ProcessEnv = process.env) {
  return {
    name: 'rifty:npm-registry',
    async configureServer(server: MiddlewareServer) {
      server.middlewares.use(REGISTRY_ROUTE, await middleware(env));
    },
    async configurePreviewServer(server: MiddlewareServer) {
      server.middlewares.use(REGISTRY_ROUTE, await middleware(env));
    },
  };
}
