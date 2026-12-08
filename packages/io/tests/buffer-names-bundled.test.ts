import { Buffer as NodeBuffer } from 'node:buffer';
/**
 * `Buffer`'s names are live Node's whatever a bundler does to identifiers: io's `buffer.ts` bundled by
 * real esbuild plain, minified (Vite's default, no keepNames: `Buffer.name === 'n'` on c13cc2fb0) and
 * minified with keepNames. Checked: `Buffer.name` and its descriptor, an instance's constructor name,
 * its tag, `util.inspect(Buffer)`'s head, the `name` of every own static and prototype method.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { build } from 'esbuild';
import { afterAll, expect, it } from 'vitest';

type AnyBuffer = typeof NodeBuffer;
const ENTRY = fileURLToPath(new URL('../src/buffer.ts', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'io-buffer-names-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const methodNames = (o: object): Record<string, string> =>
  Object.fromEntries(
    Object.getOwnPropertyNames(o)
      .filter((k) => k !== 'constructor')
      .map((k) => [k, Object.getOwnPropertyDescriptor(o, k)?.value] as const)
      .filter(([, v]) => typeof v === 'function')
      .map(([k, v]) => [k, (v as () => unknown).name]),
  );

const shape = (B: AnyBuffer) => ({
  name: B.name,
  nameDescriptor: Object.getOwnPropertyDescriptor(B, 'name'),
  instance: B.from('a').constructor.name,
  tag: Object.prototype.toString.call(B.from('a')),
  inspect: inspect(B).split('\n')[0],
});
const node = {
  ...shape(NodeBuffer),
  statics: methodNames(NodeBuffer),
  methods: methodNames(NodeBuffer.prototype),
};
/** Node's names for the keys rifty defines (a key Node lacks reads `undefined`: a difference). */
const nodeFor = (got: Record<string, string>, all: Record<string, string>) =>
  Object.fromEntries(Object.keys(got).map((k) => [k, all[k]]));

for (const [label, options] of [
  ['plain', {}],
  ['minified', { minify: true }],
  ['minified, keepNames', { minify: true, keepNames: true }],
] as const) {
  it(`names = Node's: ${label}`, async () => {
    const out = await build({
      entryPoints: [ENTRY],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      logLevel: 'silent',
      ...options,
    });
    const file = join(dir, `${label.replace(/\W+/g, '-')}.mjs`);
    writeFileSync(file, out.outputFiles[0]?.text ?? '');
    const { Buffer } = (await import(pathToFileURL(file).href)) as { Buffer: AnyBuffer };
    const statics = methodNames(Buffer);
    const methods = methodNames(Buffer.prototype);
    expect({ ...shape(Buffer), statics, methods }).toEqual({
      ...shape(NodeBuffer),
      statics: nodeFor(statics, node.statics),
      methods: nodeFor(methods, node.methods),
    });
  });
}
