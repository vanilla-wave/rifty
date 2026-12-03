import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { MemoryVfs } from '../../../vfs/src/index.ts';
import type * as ProjectTools from './index.ts';

// The published `./project-tools` entry (the package's own tsup config) reaches neither Pi nor
// the session runtime. JS: esbuild metafile over the built chunks — every bare import, static or
// dynamic, is an external import record. Declarations: walk the chunks, incl. `import("x")` types.
async function jsGraph(directory: string, entry: string) {
  const result = await build({
    entryPoints: [join(directory, entry)],
    bundle: true,
    packages: 'external',
    write: false,
    metafile: true,
    format: 'esm',
    outdir: join(directory, 'graph'),
    logLevel: 'silent',
  });
  const external = new Set<string>();
  let text = '';
  for (const [input, value] of Object.entries(result.metafile.inputs)) {
    text += await readFile(input, 'utf8');
    for (const record of value.imports) if (record.external) external.add(record.path);
  }
  return { bare: [...external].sort(), text, inputs: Object.keys(result.metafile.inputs) };
}

async function reach(directory: string, entry: string) {
  const bare = new Set<string>();
  let text = '';
  const seen = new Set<string>();
  const pending = [entry];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await readFile(join(directory, file), 'utf8');
    text += source;
    for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (!specifier) continue;
      if (!specifier.startsWith('.')) bare.add(specifier);
      // Declaration chunks import `./x.js` for `./x.d.ts`.
      else pending.push(file.endsWith('.d.ts') ? specifier.replace(/\.js$/, '.d.ts') : specifier);
    }
  }
  return { bare: [...bare].sort(), text };
}

it(
  'builds a project-tools entry free of Pi and the session runtime',
  { timeout: 120_000 },
  async () => {
    const packageDir = fileURLToPath(new URL('../..', import.meta.url));
    // Inside the package so the built entry resolves the package's own dependencies.
    const outDir = await mkdtemp(join(packageDir, 'node_modules/.project-tools-build-'));
    try {
      const cli = createRequire(import.meta.url).resolve('tsup/dist/cli-default.js');
      await promisify(execFile)(process.execPath, [cli, '--out-dir', outDir], { cwd: packageDir });
      const js = await jsGraph(outDir, 'project-tools.js');
      expect(js.inputs.some((input) => input.endsWith('/index.js'))).toBe(false);
      const dts = await reach(outDir, 'project-tools.d.ts');
      expect(js.bare).toEqual(['@riftydev/io', 'minimatch']);
      expect(dts.bare).toEqual([]);
      for (const text of [js.text, dts.text]) expect(text).not.toContain('createAgentSession');
      // Control: the root entry reaches both, so the walk would see them.
      const root = await jsGraph(outDir, 'index.js');
      expect(root.bare).toContain('@earendil-works/pi-agent-core');
      expect(root.text).toContain('createAgentSession');

      // The built entry runs: a host's own loop over its files.
      const built = (await import(
        /* @vite-ignore */ pathToFileURL(join(outDir, 'project-tools.js')).href
      )) as typeof ProjectTools;
      const vfs = new MemoryVfs();
      await vfs.mkdir('/p/src', { recursive: true });
      await vfs.writeFile('/p/src/a.ts', 'one\n');
      await vfs.writeFile('/p/src/b.tsx', 'two\n');
      await vfs.writeFile('/p/src/c.bin', Uint8Array.of(0));
      const project = {
        root: '/p',
        files: {
          read: async (path: string) => built.decodeText(await vfs.readFile(path)),
          list: async (path: string) =>
            (await vfs.readdir(path)).map((entry) => ({
              path: `${path}/${entry.name}`,
              kind: entry.isDirectory ? ('dir' as const) : ('file' as const),
            })),
          async change(path: string, transform: (current: string | null) => string | null) {
            const next = transform((await vfs.exists(path)) ? await vfs.readFileText(path) : null);
            if (next === null) await vfs.rm(path);
            else await vfs.writeFile(path, next);
          },
        },
      };
      expect(await built.glob(project, 'src/*.{ts,tsx}')).toEqual({
        paths: ['src/a.ts', 'src/b.tsx'],
        capped: false,
      });
      expect(await built.grep(project, { pattern: 'two' })).toEqual({
        matches: [{ path: 'src/b.tsx', line: 1, text: 'two' }],
        capped: false,
      });
      expect(
        await built.applyPatch(
          project,
          '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-one\n+ONE\n',
        ),
      ).toMatchObject({ ok: true });
      expect(await vfs.readFileText('/p/src/a.ts')).toBe('ONE\n');
      await expect(
        built.applyPatch(project, '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-one\n+x\n'),
      ).rejects.toBeInstanceOf(built.ProjectToolError);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  },
);
