import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = new URL('.', import.meta.url);
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, dir)), 'utf8');

describe('ts-lsp worker bootstrap keeps the package endpoint in production bundles', () => {
  it('imports and calls the package worker boot explicitly', () => {
    // residual source pin: emitted-bundle shape (explicit binding + call so the
    // worker chunk keeps the endpoint) on a worker-only entry that boots the
    // LS at import — unobservable from node; browser-unit/prod lane material.
    const src = read('ts-lsp-worker-entry.ts');
    expect(src).toMatch(
      /import\s+\{\s*bootTsLanguageServiceWorker\s*\}\s+from\s+['"]@riftydev\/ts-language-service\/worker\/entry['"]/,
    );
    expect(src).toMatch(/\bbootTsLanguageServiceWorker\(\)/);
    expect(src).not.toMatch(/\bvoid\s+bootTsLanguageServiceWorker\b/);
  });
});
