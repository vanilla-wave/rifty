/**
 * The guest bundle's stream core (ADR-0575 §7, `scripts/node-stream-core.mjs`): what the build puts in
 * place of io's hand-written streams, that each replacement fails the build rather than go unmet, and
 * that the text it ships is the generated file's.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { type BuildOptions, type Plugin, build } from 'esbuild';
import type TS from 'typescript';
import { describe, expect, it } from 'vitest';
import { childOut } from '../../isolate-host/tests/support.ts';
import {
  coreExpression,
  nodeStreamCore,
  withLostFile,
  withOpenedFile,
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
/** The entry with `extra` after it: the package's `sideEffects: false` drops a bare import of it. */
const entryWith = (extra: string): Plugin =>
  instead(
    'isolate-guest/src/guest/entry.ts',
    `${read('isolate-guest/src/guest/entry.ts')}\n${extra}`,
    'ts',
  );
/** A module of the build replaced before the selection sees it. */
const instead = (path: string, contents: string, loader: 'js' | 'ts' = 'js'): Plugin => ({
  name: 'instead',
  setup(b) {
    b.onLoad({ filter: /\.[jt]s$/ }, (a) =>
      a.path === join(PACKAGES, path)
        ? { contents, loader, resolveDir: dirname(a.path) }
        : undefined,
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
    // Nor of rifty's fs streams (unit 9-i).
    expect(
      (inputs['dist/guest.js'] ?? []).filter((f) =>
        /\/(?:fs-streams|fs-stream-flags)\.ts$/.test(f),
      ),
    ).toEqual([]);
    // A binding of each, by a name no minifier runs over.
    for (const name of [
      'ChunkDecoder',
      'class FileWriteStream',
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
    // `coreExpression` back to the file: nothing but its ES import and exports' spelling is not the file's.
    const [comments, ...rest] = core
      .slice("((setPrimordials) => {\n'use strict';\n".length, -'})'.length)
      .replace(
        /^const (?=(?:PRIMORDIALS|BINDINGS|INTERNAL_BINDINGS|PROCESS_MEMBERS) = )/gm,
        'export const ',
      )
      .replace(/^return (?=function createNodeStreamCore\()/m, 'export default ')
      .split(/^(?=export const PRIMORDIALS)/m);
    const file = `${comments}import { primordials as setPrimordials } from '../../../primordials/node-primordials.ts';\n${rest.join('')}`;
    expect(file).toBe(GENERATED);
    expect(bundleText()).not.toContain('__RIFTY_NODE_STREAM_CORE__');
    // Its one parameter is io's one object, by the bundle's name for it.
    const [, name] =
      /^ {2}var (primordials\d*) = \/\* @__PURE__ \*\/ build\(\);$/m.exec(bundleText()) ?? [];
    expect(name).toBeDefined();
    expect(bundleText().slice(at + core.length)).toMatch(new RegExp(`^\\(${name}\\);`));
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
      "import { primordials as setPrimordials } from '../../../primordials/node-primordials.ts';\nexport default function createNodeStreamCore() { return (function () { return this; })(); }";
    expect(runInNewContext(`${coreExpression(probe)}({})()`)).toBe(undefined);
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
  it('the generated core’s import of io’s primordials: none, or another', () => {
    for (const changed of [
      GENERATED.replace('import { primordials as', 'import { other as'),
      GENERATED.replace(/^import .*\n/m, ''),
    ])
      expect(() => coreExpression(changed)).toThrow(/found 0 times/);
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
  it('fs-fd-sync.ts’s record of a descriptor and fs-fd.ts’s one point: none, or two; the text put there', () => {
    const path = JSON.stringify(join(PACKAGES, 'isolate-guest/src/guest/open-file.ts')).slice(
      1,
      -1,
    );
    /** The lines `edit` adds to `text`, and that it removes none. */
    const added = (text: string, edited: string): string[] => {
      const lines = text.split('\n');
      const more: string[] = [];
      let at = 0;
      for (const line of edited.split('\n')) {
        if (line === lines[at]) at++;
        else more.push(line);
      }
      expect(at).toBe(lines.length);
      return more;
    };
    const sync = read('runtime-js/src/builtins/fs-fd-sync.ts');
    const fd = read('runtime-js/src/builtins/fs-fd.ts');
    expect(added(sync, withOpenedFile(sync))).toEqual([
      '    ino: inodeOf(resolvePath(p)),',
      `import { inodeOf } from '${path}';`,
    ]);
    expect(added(fd, withLostFile(fd))).toEqual([
      '    if (lostItsFile(record)) record.replaced = true;',
      `import { lostItsFile } from '${path}';`,
    ]);
    const twice = (text: string, anchor: string): string =>
      text.replace(anchor, `${anchor}${anchor}`);
    for (const [edit, text, anchor] of [
      [withOpenedFile, sync, '  fdTable.set(fd, {\n    path: resolvePath(p),\n'],
      [withLostFile, fd, "    if (record.replaced) throw new VfsError('ENOENT', record.path);\n"],
    ] as const) {
      expect(() => edit(text.replace(anchor, ''))).toThrow(/found 0 times/);
      expect(() => edit(twice(text, anchor))).toThrow(/found 2 times/);
    }
    // `fs.ts` and its fd core reach a descriptor's file only through that point.
    const fs = read('runtime-js/src/builtins/fs.ts') + sync;
    expect([fs.match(/record\.path\b/g), fs.match(/onFdFile\(/g)?.length]).toEqual([null, 6]);
    // The one point a call by descriptor passes: no other read of the table but `close`'s delete; the lookup is
    // fs-fd.ts's `getFd` (beside `cp`'s walk of the open files).
    expect(fs.match(/fdTable\.\w+\(/g)).toEqual(['fdTable.set(', 'fdTable.delete(']);
    expect(fd.match(/fdTable\.\w+\(/g)).toEqual(['fdTable.get(', 'fdTable.values(']);
  });
  it('fs.ts’s import of its streams', async () => {
    const fs = read('runtime-js/src/builtins/fs.ts');
    const elsewhere = fs.replaceAll(
      "'./fs-streams.ts'",
      `'${join(PACKAGES, 'runtime-js/src/builtins/fs-streams.ts')}'`,
    );
    const changed: Plugin = {
      name: 'changed',
      setup(b) {
        b.onLoad({ filter: /builtins\/fs\.ts$/ }, ({ path }) => ({
          contents: elsewhere,
          loader: 'ts',
          resolveDir: dirname(path),
        }));
      },
    };
    expect(await fails(guestBuild([changed, nodeStreamCore]))).toMatch(
      /stream core selection did not meet .*builtins\/fs-streams\.ts/,
    );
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

it('the replacement exports every value fs.ts takes from its streams', () => {
  const taken = [
    ...read('runtime-js/src/builtins/fs.ts').matchAll(
      /(?:import|export) \{([^}]*)\} from '\.\/fs-streams\.ts';/g,
    ),
  ].flatMap(([, names = '']) => names.split(',').flatMap((n) => n.trim() || []));
  expect([...new Set(taken)].sort()).toEqual([
    'FileReadStream',
    'FileWriteStream',
    'createReadStream',
    'createWriteStream',
  ]);
  const exported = [
    ...read('isolate-guest/src/guest/node-fs-streams.ts').matchAll(
      /^export (?:let|function) (\w+)/gm,
    ),
  ].map((m) => m[1] as string);
  expect([...new Set(taken)].filter((n) => !exported.includes(n))).toEqual([]);
});

describe('no module of the bundle reads a stream class before the core is created', () => {
  /** The bundle over streams whose every read throws, evaluated as an embedder does, up to `run`. */
  async function load(extra = ''): Promise<string> {
    // CommonJS, so that each use is a property read when it runs, not a binding resolved at build.
    const throwing = `const g = (k) => { throw new Error('read at load: ' + k) };
module.exports = { createStreamCore() { globalThis.__created = true; return require('@riftydev/io/streams/node') }, loadZlib() { return g('zlib') }, ${NAMES.map((n) => `get ${n}() { return g('${n}') }`).join(', ')} };`;
    const stub: Plugin = {
      name: 'stub',
      setup(b) {
        b.onResolve({ filter: /^stub:streams$/ }, () => ({
          path: 'streams.cjs',
          namespace: 'stub',
        }));
        b.onLoad({ filter: /./, namespace: 'stub' }, () => ({
          contents: throwing,
          loader: 'js',
          resolveDir: PACKAGE,
        }));
      },
    };
    const text = await guestBuild([
      stub,
      instead(
        'isolate-guest/src/guest/node-streams.ts',
        `export { createStreamCore, loadZlib, ${NAMES.join(', ')} } from 'stub:streams';`,
      ),
      entryWith(extra),
      nodeStreamCore,
    ]);
    expect(text.match(/read at load/g)).toHaveLength(1);
    const bridge = {
      write() {},
      timerStart() {},
      timerClear() {},
      now: () => 0,
      random: (n: number) => new Uint8Array(n),
      timeOrigin: 0,
    };
    try {
      const realm: { __riftyGuest?: { run(code: string): unknown }; __created?: true } = {};
      Object.assign(realm, { __riftyIsolateHost: bridge, __RIFTY_NODE_STREAM_CORE__: undefined });
      runInNewContext(text, realm);
      // `run` sets up, up to the core's creation (the mark's `undefined` factory: no run follows).
      realm.__riftyGuest?.run('');
      return realm.__created === true ? 'set up' : 'no setUp';
    } catch (e) {
      return (e as Error).message;
    }
  }
  it('loads, and sets up to the core’s creation', async () => {
    expect(await load()).toBe('set up');
  });
  it('control: a read in setUp is seen', async () => {
    expect(
      await load(
        "import { Transform as late } from '@riftydev/io';\nconst freeze = Object.defineProperty;\nObject.defineProperty = function (...a) { if (a[1] === 'AbortController') void late; return freeze(...a); };",
      ),
    ).toBe('no setUp');
  });
  it('control: a read at load throws', async () => {
    expect(
      await load(
        "import { Transform } from '@riftydev/io';\nglobalThis.x = class extends Transform {};",
      ),
    ).toBe('read at load: Transform');
  });
});

describe('io’s primordials in the isolate', () => {
  const FILE = join(PACKAGES, 'io/src/primordials/generated/primordials.js');
  /** `expression` of the bundle's realm after the bundle loaded, in isolated-vm. */
  async function inIsolate(expression: string): Promise<unknown> {
    const text = await guestBuild([
      entryWith(`import { primordials as probed } from '@riftydev/io';
import nodePrimordials from '${FILE}';
globalThis.__probe = () => JSON.stringify(${expression});`),
      nodeStreamCore,
    ]);
    const ivm = createRequire(join(PACKAGES, 'isolate-host/package.json')).resolve('isolated-vm');
    const child = `const ivm = require(${JSON.stringify(ivm)});
const isolate = new ivm.Isolate({ memoryLimit: 256 });
const context = isolate.createContextSync();
context.evalClosureSync('globalThis.__riftyIsolateHost = { timeOrigin: 0, now: () => 0, random: (n) => new Uint8Array(n), write() {}, timerStart() {}, timerClear() {} }');
isolate.compileScriptSync(require('node:fs').readFileSync(0, 'utf8')).runSync(context);
process.stdout.write(context.evalSync('__probe()'));`;
    return JSON.parse(
      await childOut(process.execPath, ['--no-node-snapshot', '-e', child], {
        input: withStreamCore(
          text.replace(
            '__RIFTY_NODE_STREAM_CORE__(',
            '((f) => (p) => { globalThis.__handed = p; return f(p); })(__RIFTY_NODE_STREAM_CORE__)(',
          ),
        ),
      }),
    );
  }
  it('are the object the core’s text is given', async () => {
    expect(await inIsolate('[globalThis.__handed === probed, typeof probed.SafeMap]')).toEqual([
      true,
      'function',
    ]);
  });
  // No `ErrorPrepareStackTrace`: the realm's hook (ADR-0581) is installed in `setUp()`, after io built
  // the object; so the keys are Node's own, not the one more the in-process realms have.
  it('have the keys of a fresh run of Node’s file there, and Node’s own', async () => {
    const [built, fresh, slot, frozen] = (await inIsolate(
      `(() => {
        const keys = (o) => Reflect.ownKeys(o).map(String);
        const again = {};
        nodePrimordials(undefined, again);
        return [keys(probed), keys(again), 'prepareStackTrace' in Error, Object.isFrozen(probed)];
      })()`,
    )) as [string[], string[], boolean, boolean];
    const node = JSON.parse(
      await childOut(process.execPath, [
        '--no-node-snapshot',
        '--expose-internals',
        '-e',
        "const { primordials } = require('internal/test/binding'); process.stdout.write(JSON.stringify(Reflect.ownKeys(primordials).map(String)))",
      ]),
    ) as string[];
    expect({
      built: built.length,
      fresh: fresh.filter((k) => !built.includes(k)),
      extra: built.filter((k) => !node.includes(k)),
      lacking: node.filter((k) => !built.includes(k)),
      slot,
      frozen,
    }).toEqual({ built: 813, fresh: [], extra: [], lacking: [], slot: false, frozen: true });
  });
});

describe('the core is created after the host installed its globals', () => {
  /** stderr of a run whose `setUp()` creates the core at `place`, in a realm with none of the web classes. */
  async function created(place: string, before = ''): Promise<string> {
    const entry = read('isolate-guest/src/guest/entry.ts');
    expect(entry.split(place)).toHaveLength(2);
    const text = await guestBuild([
      instead(
        'isolate-guest/src/guest/entry.ts',
        entry.replace(place, `${before}\ncreateStreamCore({}, undefined, {});\n${place}`),
        'ts',
      ),
      nodeStreamCore,
    ]);
    const written: Uint8Array[] = [];
    const realm = {
      __riftyIsolateHost: {
        write: (_fd: number, bytes: Uint8Array) => written.push(bytes),
        timerStart() {},
        timerClear() {},
        now: () => 0,
        random: (n: number) => new Uint8Array(n),
        timeOrigin: 0,
      },
    };
    runInNewContext(`${withStreamCore(text)};__riftyGuest.run('1')`, realm);
    return Buffer.concat(written).toString();
  }
  it('before its ceilings, or before `AbortController`: throws by name', async () => {
    expect(await created('  installCeilingGlobals();')).toContain(
      'node-streams: this realm has no AbortController when the core is created',
    );
    expect(await created('  const { webidl, blob } = installBlobGlobals();')).toContain(
      'node-streams: this realm has no AbortController when the core is created',
    );
  });
  it('after all of them, over the ceilings: no throw', async () => {
    expect(await created('  // Last: the core captures')).toBe('');
  });
  // The generated text checks the process it is given: this realm's, as it is then, has each member.
  it.each(['emitWarning', 'nextTick', 'platform', 'stderr', 'stdout'])(
    'over this realm’s process: without its `%s` it throws by name',
    async (member) => {
      expect(
        await created(
          '  // Last: the core captures',
          `if (!Reflect.deleteProperty(riftyProcess, '${member}') || '${member}' in riftyProcess) throw new Error('kept');`,
        ),
      ).toContain(`node-streams: the process has no ${member}`);
    },
  );
  it('those members are the generated text’s', () =>
    expect(/^export const PROCESS_MEMBERS = (.*);$/m.exec(GENERATED)?.[1]).toBe(
      '["emitWarning","nextTick","noDeprecation","platform","stderr","stdout"]',
    ));
});
