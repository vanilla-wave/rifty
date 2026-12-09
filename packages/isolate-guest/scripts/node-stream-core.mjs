/**
 * The guest build's stream core selection (ADR-0575 §7): Node's generated core in place of io's
 * hand-written streams and runtime-js's hand-written fs streams (§3, unit 9-i), in this bundle alone.
 * One realm, one core. Seven modules, by exact path; a path the build did not reach or an anchor it did
 * not find exactly once fails the build.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const IO_INDEX = `${ROOT}packages/io/src/index.ts`;
const IO_STREAMS = `${ROOT}packages/io/src/streams/index.ts`;
const CORE = `${ROOT}packages/io/src/streams/node/generated/node-streams.js`;
const STREAM = `${ROOT}packages/runtime-js/src/builtins/stream.ts`;
const ZLIB = `${ROOT}packages/runtime-js/src/builtins/zlib.ts`;
const FS = `${ROOT}packages/runtime-js/src/builtins/fs.ts`;
const FS_FD = `${ROOT}packages/runtime-js/src/builtins/fs-fd.ts`;
const FS_FD_SYNC = `${ROOT}packages/runtime-js/src/builtins/fs-fd-sync.ts`;
const FS_STREAMS = `${ROOT}packages/runtime-js/src/builtins/fs-streams.ts`;
const GUEST_FS_STREAMS = `${ROOT}packages/isolate-guest/src/guest/node-fs-streams.ts`;
const OPEN_FILE = `${ROOT}packages/isolate-guest/src/guest/open-file.ts`;
const GUEST_STREAMS = `${ROOT}packages/isolate-guest/src/guest/node-streams.ts`;

const MARK = '__RIFTY_NODE_STREAM_CORE__';
/** The generated file's one import: io's primordials, which the inserted text takes as its parameter. */
const IMPORT =
  "import { primordials as setPrimordials } from '../../../primordials/node-primordials.ts';\n";
/** `stream.ts`'s statement that assembles `require('stream')` while the module loads. */
const ASSEMBLY =
  /const stream: StreamModule = Object\.assign\(Stream, \{[^{}]*\}\);\nexport default stream;\n/;

/** `text` cut at the only match of `anchor`. */
function cut(text, anchor, where) {
  const parts = text.split(anchor);
  if (parts.length !== 2)
    throw new Error(`guest bundle: ${anchor} found ${parts.length - 1} times in ${where}`);
  return parts;
}

/** Node's `require('stream')` is the constructor with its members; `streamConsumers` below it stays. */
export const withoutAssembly = (text) =>
  cut(text, ASSEMBLY, STREAM).join('export { Stream as default };\n');

/** Where `fs-fd-sync.ts` makes a descriptor's record. */
const OPENED = '  fdTable.set(fd, {\n    path: resolvePath(p),\n';
/** `fs-fd.ts`'s one point every operation on a descriptor's file passes, and its answer for a lost file. */
const ON_FILE = "    if (record.replaced) throw new VfsError('ENOENT', record.path);\n";

/** The record knows its file, not only its path (`open-file.ts`). */
export const withOpenedFile = (text) =>
  `${cut(text, OPENED, FS_FD_SYNC).join('  fdTable.set(fd, {\n    ino: inodeOf(resolvePath(p)),\n    path: resolvePath(p),\n')}import { inodeOf } from '${OPEN_FILE}';\n`;
/** A descriptor whose file is not at its path any more has lost it, as one a `cp` replaced. */
export const withLostFile = (text) =>
  `${cut(text, ON_FILE, FS_FD).join(`    if (lostItsFile(record)) record.replaced = true;\n${ON_FILE}`)}import { lostItsFile } from '${OPEN_FILE}';\n`;

const LOADS = {
  [FS_FD_SYNC]: (text) => ({ contents: withOpenedFile(text), loader: 'ts' }),
  [FS_FD]: (text) => ({ contents: withLostFile(text), loader: 'ts' }),
  [STREAM]: (text) => ({ contents: withoutAssembly(text), loader: 'ts' }),
  // Its `class Gzip extends Transform` evaluates at load. The guest's `zlib` is Node's lib/zlib.js
  // from the core (`node-streams.ts` `loadZlib`), and this module's only importer registers it.
  [ZLIB]: () => ({ contents: 'export default undefined;\n', loader: 'ts' }),
  // `withStreamCore` puts the text in: printed by esbuild, 40 of Node's functions are renamed.
  [CORE]: () => ({ contents: `${IMPORT}export default ${MARK}(setPrimordials);\n`, loader: 'js' }),
};

export const nodeStreamCore = {
  name: 'node-stream-core',
  setup(build) {
    const reached = new Set();
    build.onStart(() => reached.clear());
    build.onResolve({ filter: /^\.\/streams\/index\.ts$/ }, ({ importer }) => {
      if (importer !== IO_INDEX) return undefined;
      reached.add(IO_STREAMS);
      return { path: GUEST_STREAMS };
    });
    build.onResolve({ filter: /^\.\/fs-streams\.ts$/ }, ({ importer }) => {
      if (importer !== FS) return undefined;
      reached.add(FS_STREAMS);
      return { path: GUEST_FS_STREAMS };
    });
    build.onLoad({ filter: /\.[jt]s$/ }, ({ path }) => {
      const load = LOADS[path];
      if (load === undefined) return undefined;
      reached.add(path);
      return load(readFileSync(path, 'utf8'));
    });
    build.onEnd(({ errors }) => {
      const missed = [IO_STREAMS, FS_STREAMS, ...Object.keys(LOADS)].filter(
        (path) => !reached.has(path),
      );
      if (errors.length === 0 && missed.length > 0)
        throw new Error(`guest bundle: stream core selection did not meet ${missed}`);
    });
  },
};

/** The generated module (strict, as an ES module is) as one expression: its factory, by its import. */
export function coreExpression(text) {
  const own = cut(text, IMPORT, CORE).join('');
  const [head, body] = cut(own, /^export default (?=function createNodeStreamCore\()/m, CORE);
  return `((setPrimordials) => {\n'use strict';\n${head.replace(/^export (?=const )/gm, '')}return ${body}})`;
}

/** The bundle with the generated core's text, as generated, in place of the mark. */
export const withStreamCore = (bundle) =>
  cut(bundle, MARK, 'the bundle').join(coreExpression(readFileSync(CORE, 'utf8')));
