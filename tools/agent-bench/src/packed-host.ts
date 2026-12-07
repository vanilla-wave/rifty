import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { upstreamTarget } from '../../registry/src/upstream-target.ts';

const REGISTRY = '/npm-registry/';

/** The packed no-COI host: static `publicRoot`, `/npm-registry/*` passed through to the playground's route. */
export function packedHostHandler(publicRoot: string, playgroundUrl: string) {
  const registry = new URL(REGISTRY, playgroundUrl);
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    try {
      const raw = request.url ?? '/';
      const path = new URL(raw, 'http://localhost').pathname;
      if (path.startsWith(REGISTRY)) {
        const target = raw.startsWith(REGISTRY)
          ? upstreamTarget(raw.slice(REGISTRY.length - 1), registry)
          : undefined;
        if (target === undefined) {
          response.writeHead(403);
          response.end(`${raw} would leave ${registry.href}`);
          return;
        }
        // A 3xx is passed on with its Location, never followed (as the route does).
        const upstream = await fetch(target, { redirect: 'manual' });
        const location = upstream.headers.get('location');
        response.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
          ...(location === null ? {} : { Location: location }),
        });
        response.end(Buffer.from(await upstream.arrayBuffer()));
        return;
      }
      const file = resolve(publicRoot, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(`${publicRoot}/`)) throw new Error('Invalid asset path');
      const bytes = await readFile(file);
      response.writeHead(200, {
        'Content-Type': file.endsWith('.js')
          ? 'text/javascript'
          : file.endsWith('.wasm')
            ? 'application/wasm'
            : file.endsWith('.html')
              ? 'text/html'
              : 'application/octet-stream',
        'Service-Worker-Allowed': '/',
      });
      response.end(bytes);
    } catch (error) {
      response.writeHead(500);
      response.end(String(error));
    }
  };
}
