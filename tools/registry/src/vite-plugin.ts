/** Mounts `/npm-registry` on Vite dev and preview servers: the one browser-lane chokepoint (ADR-0586). */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { prepareRoute } from './prepare-route.ts';

export const REGISTRY_ROUTE = '/npm-registry';

/** The slice of Vite's dev/preview server this plugin uses (tools/ carries no vite dependency). */
interface MiddlewareServer {
  readonly middlewares: {
    use(route: string, handle: (req: IncomingMessage, res: ServerResponse) => void): unknown;
  };
}

async function mount(server: MiddlewareServer, env: NodeJS.ProcessEnv): Promise<void> {
  const { route, mode } = await prepareRoute(env);
  console.log(`[rifty-registry] ${REGISTRY_ROUTE} serves ${mode}`);
  server.middlewares.use(REGISTRY_ROUTE, route);
}

export function riftyRegistry(env: NodeJS.ProcessEnv = process.env) {
  return {
    name: 'rifty:npm-registry',
    configureServer: (server: MiddlewareServer) => mount(server, env),
    configurePreviewServer: (server: MiddlewareServer) => mount(server, env),
  };
}
