// PROBE setup of a throwaway tree (a `git worktree add` of main; README §Rerun): PR #471's generated
// core and bindings (`git archive` of REF), the variant files, PR #472's Node EventTarget module for (D),
// and this probe's realm files under `<tree>/al-probe/`. Nothing here is product code.
// usage: node prepare.mjs TREE REF   (REF: the core's commit, e.g. 7c774e383; a moving branch is refused)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: here,
  encoding: 'utf8',
}).trim();
const [tree, ref] = process.argv.slice(2);
if (!tree || !ref) throw new Error('usage: node prepare.mjs TREE REF (a commit of the core)');
if (!/^[0-9a-f]{7,40}$/.test(ref))
  throw new Error(`prepare: REF must be a commit, not a moving ref (${ref})`);
const sha = execFileSync('git', ['rev-parse', ref], { cwd: repo, encoding: 'utf8' }).trim();
execFileSync(
  'sh',
  ['-c', `git archive ${sha} packages/io/src/streams/node | tar -x -C "${tree}"`],
  { cwd: repo },
);
const node = join(tree, 'packages/io/src/streams/node');
const must = (text, from, to, what) => {
  if (!text.includes(from)) throw new Error(`prepare: ${what} not found (PR #471 changed?)`);
  return text.replace(from, to);
};
const bindings = readFileSync(join(node, 'bindings.ts'), 'utf8');
// (A): PR #471's bindings as they are (fresh symbols the host EventTarget ignores).
writeFileSync(join(node, 'bindings-A.ts'), bindings);
// (B): Node's abort_listener attaches to a dependent `AbortSignal.any([signal])` of a host signal.
const core = readFileSync(join(node, 'generated/node-streams.js'), 'utf8');
const ATTACH = `    signal.addEventListener('abort', listener, { __proto__: null, once: true, [kResistStopPropagation]: true });
    removeEventListener = () => {
      signal.removeEventListener('abort', listener);
    };`;
const DERIVED = `    // PROBE variant B (prepare.mjs): a dependent signal is aborted by the abort algorithm, not a listener.
    const { AbortSignal: HostSignal } = require('internal/abort_controller');
    if (typeof HostSignal.any === 'function' && signal instanceof HostSignal) {
      const dependent = HostSignal.any([signal]);
      dependent.addEventListener('abort', listener, { __proto__: null, once: true });
      removeEventListener = () => {
        dependent.removeEventListener('abort', listener);
      };
    } else {
${ATTACH.replace(/^/gm, '  ')}
    }`;
writeFileSync(
  join(node, 'generated/node-streams-B.js'),
  must(core, ATTACH, DERIVED, 'abort_listener attach'),
);
writeFileSync(
  join(node, 'bindings-B.ts'),
  must(
    bindings,
    "from './generated/node-streams.js'",
    "from './generated/node-streams-B.js'",
    'core import',
  ),
);
// (C), (Cl), (D): `internal/event_target` gives the variant's symbols (realm.ts sets them first).
writeFileSync(
  join(node, 'bindings-sym.ts'),
  must(
    bindings,
    `  'internal/event_target': () => ({
    kResistStopPropagation: SymbolCtor('kResistStopPropagation'),
    kWeakHandler: SymbolCtor('kWeak'),
  }),`,
    `  // PROBE (prepare.mjs): the variant's symbols, set by realm.ts before this module loads.
  'internal/event_target': () => (globalThis as unknown as Record<string, unknown>).__alEventTargetSymbols,`,
    'internal/event_target binding',
  ),
);
// (D): PR #472's generated Node EventTarget/AbortController and node-blob's webidl, from this repo's
// isolate guest, their web-shim/node-encoding inputs taken from the browser realm (d/browser-shim.ts).
const probe = join(tree, 'al-probe');
const guest = join(repo, 'packages/isolate-guest/src/guest');
mkdirSync(join(probe, 'd'), { recursive: true });
for (const f of ['loud.ts', 'node-errors.ts', 'node-internal.ts'])
  cpSync(join(guest, f), join(probe, 'd', f));
for (const d of ['node-blob', 'node-event-target'])
  cpSync(join(guest, d), join(probe, 'd', d), { recursive: true });
// Workspace package ids do not resolve from `al-probe/` (no package.json there): tree-relative paths.
const PACKAGES = {
  '@riftydev/io': 'packages/io/src/index.ts',
  '@riftydev/runtime-js/internal': 'packages/runtime-js/src/internal/index.ts',
  '@riftydev/runtime-js/builtins/process': 'packages/runtime-js/src/builtins/process.ts',
  '@riftydev/runtime-js/builtins/timers': 'packages/runtime-js/src/builtins/timers.ts',
};
for (const f of [
  'loud.ts',
  'node-errors.ts',
  'node-internal.ts',
  'node-blob/bindings.ts',
  'node-blob/byte-store.ts',
  'node-event-target/bindings.ts',
]) {
  const p = join(probe, 'd', f);
  const up = '../'.repeat(f.split('/').length + 1);
  let text = readFileSync(p, 'utf8');
  text = text.replaceAll("from '../web-shim.ts'", "from '../browser-shim.ts'");
  text = text.replaceAll("from '../node-encoding.ts'", "from '../browser-shim.ts'");
  for (const [id, path] of Object.entries(PACKAGES))
    text = text.replaceAll(`from '${id}'`, `from '${up}${path}'`);
  if (/web-shim|node-encoding|from '@riftydev/.test(text))
    throw new Error(`prepare: ${f} still imports isolate shims or package ids`);
  writeFileSync(p, text);
}
for (const f of [
  'realm.ts',
  'worker.ts',
  'c-patch.ts',
  'd/browser-shim.ts',
  'd/d-globals.ts',
  'd/fetch-bridge.ts',
])
  cpSync(join(here, f), join(probe, f));
writeFileSync(join(probe, 'REF.txt'), `${ref} ${sha}\n`);
console.log(`prepared ${tree} from ${ref} ${sha}`);
