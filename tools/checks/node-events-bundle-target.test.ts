/**
 * The ES2022 bundling requirement of Node's generated `node:events` (ADR-0580;
 * docs/public/sandbox-support.md): `@riftydev/io` bundled by esbuild at es2022 parses; lowered to
 * es2020 (Vite's dev pre-bundle default) esbuild moves `super()` into Node's `NodeError`
 * `get ["constructor"]()` and the bundle does not parse. The second row is the esbuild bug pinned:
 * red when an esbuild keeps a computed "constructor" key a method (then drop the requirement).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../../packages/io/src/index.ts', import.meta.url));

async function bundled(target: string): Promise<string> {
  const r = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target,
    logLevel: 'silent',
  });
  return (r.outputFiles[0] as { text: string }).text;
}

/** Parses `code` as a module body (an async function's, so `export` is cut and `await` allowed). */
function parseError(code: string): string | null {
  try {
    new Function(code.replace(/^export \{[^}]*\};?\s*$/m, ''));
    return null;
  } catch (error) {
    return String(error);
  }
}

describe('@riftydev/io bundle target', () => {
  it('es2022: the bundle parses', async () => {
    expect(parseError(await bundled('es2022'))).toBeNull();
  });

  it("es2020 (Vite's dev default): esbuild's class-field lowering breaks Node's NodeError", async () => {
    expect(parseError(await bundled('es2020'))).toBe(
      "SyntaxError: 'super' keyword unexpected here",
    );
  });
});
