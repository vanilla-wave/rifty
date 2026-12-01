/**
 * The guest bundle's stream core (ADR-0575 §7, `scripts/node-stream-core.mjs`): what the build puts in
 * place of io's hand-written streams, that each replacement fails the build rather than go unmet, and
 * that the text it ships is the generated file's.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { type BuildOptions, type Plugin, build } from 'esbuild';
import type TS from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  coreExpression,
  nodeStreamCore,
  withStreamCore,
  withoutAssembly,
} from '../scripts/node-stream-core.mjs';

const ts = createRequire(new URL('../../../package.json', import.meta.url))(
  'typescript',
) as typeof TS;
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string): string => readFileSync(join(PACKAGES, path), 'utf8');
const GENERATED = read('io/src/streams/node/generated/node-streams.js');
const bundleText = (): string => read('isolate-guest/dist/guest.js');
const core = coreExpression(GENERATED);

/** The guest build's options (`build-guest.mjs`), in memory. */
async function guestBuild(
  plugins: readonly Plugin[] = [nodeStreamCore],
  options: BuildOptions = {},
): Promise<string> {
  const result = await build({
    absWorkingDir: PACKAGE,
    entryPoints: ['src/guest/entry.ts'],
    inject: ['src/guest/web-shim.ts'],
    plugins: [...plugins],
    bundle: true,
    write: false,
    target: 'es2022',
    logLevel: 'silent',
    legalComments: 'none',
    platform: 'browser',
    format: 'iife',
    external: ['node:module'],
    ...options,
  });
  return result.outputFiles?.[0]?.text ?? '';
}
const fails = async (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'built',
    (e: Error) => e.message,
  );
/** A module of the build replaced before the selection sees it. */
const instead = (path: string, contents: string, loader: 'js' | 'ts' = 'js'): Plugin => ({
  name: 'instead',
  setup(b) {
    b.onLoad({ filter: /\.[jt]s$/ }, (a) =>
      a.path === join(PACKAGES, path) ? { contents, loader, resolveDir: PACKAGE } : undefined,
    );
  },
});

describe('the bundle', () => {
  it('holds one core: no module of io’s hand-written streams, none of its exit emulation', () => {
    const inputs = JSON.parse(read('isolate-guest/.bundle-inputs.json')) as Record<
      string,
      string[]
    >;
    const streams = (inputs['dist/guest.js'] ?? []).filter((f) => f.includes('io/src/streams/'));
    expect(streams).toEqual([
      'packages/io/src/streams/node/bindings.ts',
      'packages/io/src/streams/node/generated/node-streams.js',
      'packages/io/src/streams/node/index.ts',
      'packages/io/src/streams/node/zlib-constants.ts',
    ]);
    // A binding of each, by a name no minifier runs over.
    for (const name of [
      'publishedConstructor',
      'makeCallableStreamConstructor',
      'flowsAtExit',
      'PassThroughImplementation',
      'class Gzip extends',
    ])
      expect(bundleText().includes(name), name).toBe(false);
  });

  it('carries the generated file’s text, byte for byte, once', () => {
    const at = bundleText().indexOf(core);
    expect(at).toBeGreaterThan(0);
    expect(bundleText().indexOf(core, at + 1)).toBe(-1);
    // `coreExpression` back to the file: nothing but its ES exports' spelling is not the file's.
    const file = core
      .slice("(() => {\n'use strict';\n".length, -'})()'.length)
      .replace(
        /^const (?=(?:PRIMORDIALS|BINDINGS|INTERNAL_BINDINGS|PROCESS_MEMBERS) = )/gm,
        'export const ',
      )
      .replace(/^return (?=function createNodeStreamCore\()/m, 'export default ');
    expect(file).toBe(GENERATED);
    expect(bundleText()).not.toContain('__RIFTY_NODE_STREAM_CORE__');
  });

  it('the text reads no name of the bundle around it', () => {
    // Without JSDoc, whose type names the checker resolves too.
    const code = core.replace(/\/\*\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    const name = 'core.js';
    const host = ts.createCompilerHost({});
    const program = ts.createProgram(
      [name],
      { allowJs: true, checkJs: true, noLib: true, noEmit: true, types: [], target: 99 },
      {
        ...host,
        fileExists: (f) => f === name,
        readFile: (f) => (f === name ? code : undefined),
        getSourceFile: (f, version) =>
          f === name ? ts.createSourceFile(f, code, version, true, ts.ScriptKind.JS) : undefined,
      },
    );
    const file = program.getSourceFile(name);
    const free = new Set<string>();
    // 2304, 2552, 2580, …: "Cannot find name 'X'".
    for (const d of program.getSemanticDiagnostics(file))
      for (const m of ts
        .flattenDiagnosticMessageText(d.messageText, '\n')
        .matchAll(/^Cannot find name '(\w+)'/g))
        free.add(m[1] as string);
    // Read when the core is created, by its loader (`TypeError`) and modules (`NaN`, `Infinity`).
    expect([...free].sort()).toEqual(['Infinity', 'NaN', 'TypeError']);
    const bundle = ts.createSourceFile('b.js', bundleText(), 99, true, ts.ScriptKind.JS);
    const bound = new Set<string>();
    const bind = (n: TS.Node): void => {
      if ((ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name))
        bound.add(n.name.text);
      else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name)
        bound.add(n.name.text);
      // Not into a function: the scope around the core is the bundle's one arrow.
      if (!ts.isFunctionLike(n) && !ts.isClassLike(n)) ts.forEachChild(n, bind);
    };
    const iife = bundle.statements.find((n) => n.getText().startsWith('(() => {'));
    const arrow = (n: TS.Node): TS.ArrowFunction | undefined =>
      ts.isArrowFunction(n) ? n : ts.forEachChild(n, arrow);
    const body = arrow(iife as TS.Node)?.body;
    ts.forEachChild(body as TS.Node, bind);
    expect(bound.size).toBeGreaterThan(2000);
    expect([...free].filter((f) => bound.has(f))).toEqual([]);
  });

  it('the text is strict, as an ES module and Node’s files are', () => {
    const probe =
      'export default function createNodeStreamCore() { return (function () { return this; })(); }';
    expect(runInNewContext(`${coreExpression(probe)}()`)).toBe(undefined);
  });
});

describe('a replacement that is not met fails the build', () => {
  const stream = read('runtime-js/src/builtins/stream.ts');
  it('stream.ts’s assembly: none, or two', () => {
    expect(() =>
      withoutAssembly(stream.replace('Object.assign(Stream', 'assemble(Stream')),
    ).toThrow(/found 0 times/);
    expect(() => withoutAssembly(stream + stream)).toThrow(/found 2 times/);
    expect(withoutAssembly(stream)).toContain('streamConsumers');
    expect(withoutAssembly(stream)).not.toContain('Object.assign(Stream');
  });
  it('the generated core’s export, and the mark: none, or two', () => {
    expect(() => coreExpression(GENERATED.replace('export default function', 'function'))).toThrow(
      /found 0 times/,
    );
    expect(() => coreExpression(GENERATED + GENERATED)).toThrow(/found 2 times/);
    expect(() => withStreamCore('no mark')).toThrow(/found 0 times/);
    const mark = '__RIFTY_NODE_STREAM_CORE__';
    expect(() => withStreamCore(`${mark};${mark}`)).toThrow(/found 2 times/);
  });
  it('a path the build does not reach', async () => {
    expect(
      await fails(
        guestBuild([nodeStreamCore], {
          entryPoints: undefined,
          inject: [],
          stdin: { contents: "import '@riftydev/vfs';", resolveDir: PACKAGE },
        }),
      ),
    ).toMatch(/stream core selection did not meet .*io\/src\/streams\/index\.ts/);
    expect(
      await fails(
        guestBuild([
          instead('runtime-js/src/builtins/zlib.ts', 'export default 1'),
          nodeStreamCore,
        ]),
      ),
    ).toMatch(/stream core selection did not meet .*builtins\/zlib\.ts/);
  });
  it('an import by name from zlib.ts', async () => {
    const index = read('runtime-js/src/builtins/index.ts');
    expect(
      await fails(
        guestBuild([
          instead(
            'runtime-js/src/builtins/index.ts',
            `${index.replaceAll("'./", `'${join(PACKAGES, 'runtime-js/src/builtins')}/`)}\nimport { gzip } from '${join(PACKAGES, 'runtime-js/src/builtins/zlib.ts')}'; registerBuiltin('x', () => gzip);`,
            'ts',
          ),
          nodeStreamCore,
        ]),
      ),
    ).toMatch(/No matching export .* for import "gzip"/);
  });
});

const NAMES = [
  ...read('isolate-guest/src/guest/node-streams.ts').matchAll(/^export let (\w+)/gm),
].map((m) => m[1] as string);

it('the replacement exports every value io takes from its streams', () => {
  // esbuild drops a re-export it finds nowhere from a TypeScript file: it could be a type.
  const [, block = ''] =
    /export \{([^}]*)\} from '\.\/streams\/index\.ts';/.exec(read('io/src/index.ts')) ?? [];
  const taken = block.split(',').flatMap((n) => (/^\s*(?:type\s|$)/.test(n) ? [] : [n.trim()]));
  expect(taken).toHaveLength(16);
  expect([...NAMES].sort()).toEqual(taken.sort());
});

describe('no module of the bundle reads a stream class while it loads', () => {
  /** The bundle over streams whose every read throws, evaluated as an embedder does, up to `run`. */
  async function load(extra = ''): Promise<string> {
    const throwing = `const g = (k) => { throw new Error('read at load: ' + k) };
module.exports = { createStreamCore() { require('@riftydev/io/streams/node') }, ${NAMES.map((n) => `get ${n}() { return g('${n}') }`).join(', ')} };`;
    const text = await guestBuild(
      [instead('isolate-guest/src/guest/node-streams.ts', throwing), nodeStreamCore],
      {
        entryPoints: undefined,
        stdin: {
          contents: `import './src/guest/entry.ts';\n${extra}`,
          resolveDir: PACKAGE,
          loader: 'ts',
        },
      },
    );
    const bridge = {
      write() {},
      timerStart() {},
      timerClear() {},
      now: () => 0,
      random: (n: number) => new Uint8Array(n),
      timeOrigin: 0,
    };
    try {
      runInNewContext(text, { __riftyIsolateHost: bridge, __RIFTY_NODE_STREAM_CORE__: undefined });
      return 'loaded';
    } catch (e) {
      return (e as Error).message;
    }
  }
  it('loads', async () => {
    expect(await load()).toBe('loaded');
  });
  it('control: a read at load throws', async () => {
    expect(
      await load(
        "import { Transform } from '@riftydev/io';\nglobalThis.x = class extends Transform {};",
      ),
    ).toBe('read at load: Transform');
  });
});
