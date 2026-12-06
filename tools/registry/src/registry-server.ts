/**
 * The `/npm-registry` handler as a standalone local registry for Node-side
 * gate tests that run a real package manager (ADR-0584). Same mode switch and
 * lane default as the Playwright configs: replay unless `RIFTY_REGISTRY` says.
 */
import { readFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareRegistry } from './registry-config.ts';
import { createRegistryHandler } from './registry-handler.ts';

export interface LocalRegistry {
  /** `http://127.0.0.1:<port>/`: pass as npm's `--registry`. */
  readonly url: string;
  /** Replay misses so far (a test asserts none, like the Playwright teardown). */
  misses(): string[];
  close(): Promise<void>;
}

export async function startRegistryServer(env = process.env): Promise<LocalRegistry> {
  const missLog = join(tmpdir(), `rifty-registry-misses-${process.pid}-${Date.now()}.jsonl`);
  const options = await prepareRegistry({
    ...env,
    RIFTY_REGISTRY: env.RIFTY_REGISTRY ?? 'replay',
    RIFTY_REGISTRY_MISSES: missLog,
  });
  const handler = createRegistryHandler(options);
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    misses: () => {
      try {
        return readFileSync(missLog, 'utf8')
          .split('\n')
          .filter((l) => l !== '')
          .map((l) => (JSON.parse(l) as { message: string }).message);
      } catch {
        return [];
      }
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
