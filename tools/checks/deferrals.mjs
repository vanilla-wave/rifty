#!/usr/bin/env node
/**
 * Deferral ratchet (ADR-0557, PR #486). Work that in Node is a tick, a thread-pool or another loop
 * completion goes through `packages/io/src/deferral.ts`, which refuses it once the process is
 * exiting: run as a raw microtask it comes after `'exit'` and can set a status Node never reads.
 * Two exact counts per file:
 * - raw deferrals, each a real promise job or no deferral, with its reason (`ALLOWED`);
 * - gate calls, each claimed by a site of `deferral-sites.mjs`, which says Node's mechanism and the
 *   differential cells (or why none) — a new gate call without its site is red.
 *
 * What it cannot see, a regex scan of code with comments stripped: a promise built another way
 * (`new Promise(…).then`, `.finally`, an `async` function over a host promise), a host timer
 * (`setTimeout`, which an ended loop does not fire), an alias not ending in `ueueMicrotask`, a
 * callback made inside the call; `fs.promises` and the fs callbacks, which settle from `ioTurn`, an
 * immediate the ended loop does not run; an alias of a gate (`const d = deferTick`), which counts no
 * call; `Promise.resolve(f()).then(` with nested parentheses; a raw `process.nextTick(`, which refuses
 * itself. `Promise.try(` / `.resolve().finally(` are matched. Scanned raw:
 * `ROOTS`; `net`, `kernel` and `workbench` run on hosts that end their process at once (no status
 * read after the microtasks), so their raw ones are counted as a burn-down, not classified.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES } from './deferral-sites.mjs';

export const ROOTS = [
  'packages/runtime-js/src/builtins',
  'packages/io/src',
  'packages/isolate-guest/src',
  'packages/net/src',
  'packages/kernel/src',
  'packages/workbench/src',
];

/** File → the raw deferrals it keeps, and why each is none of the three kinds. */
export const ALLOWED = [
  [
    'packages/io/src/events/bindings.ts',
    4,
    'Node’s `task_queues.queueMicrotask` handed to its generated source; its `nextTick` with no registered `process`',
  ],
  [
    'packages/io/src/streams/node/bindings.ts',
    3,
    'Node’s `task_queues.queueMicrotask`, the host’s captured for the stream core’s generated source (a list entry, the capture, the binding); no call',
  ],
  ['packages/io/src/streams/node-flowing.ts', 1, 'clears rifty’s own flag; runs no guest code'],
  [
    'packages/isolate-guest/src/guest/node-blob/bindings.ts',
    2,
    'Node’s `task_queues.queueMicrotask`, handed to its generated source',
  ],
  ['packages/isolate-guest/src/guest/web-shim.ts', 2, 'the guest’s own `queueMicrotask`'],
  [
    'packages/runtime-js/src/builtins/host-async-hold.ts',
    2,
    'marks the end of a settled reaction; runs no guest code',
  ],
  ['packages/io/src/deferral.ts', 1, 'the helper itself'],
  [
    'packages/io/src/streams/pipeline.ts',
    2,
    'detaches rifty’s own error absorbers; runs no guest code',
  ],
  [
    'packages/io/src/streams/readable.ts',
    5,
    'an async iterator’s promise job; the four coalesced stream steps; each latches its flag only after `tickRefused()`, read once as Node reads `_exiting` once',
  ],
  [
    'packages/io/src/streams/writable.ts',
    1,
    'no registered `process`: a bare io host, otherwise `process.nextTick`',
  ],
  [
    'packages/runtime-js/src/builtins/child_process-exec.ts',
    3,
    'one message on the receiver’s loop and two references to the host’s `queueMicrotask` (capture and child timers export, neither calls it)',
  ],
  [
    'packages/runtime-js/src/builtins/child_process-child.ts',
    2,
    'a message or signal to another process in this realm: the receiver’s loop, not the sender’s',
  ],
  [
    'packages/runtime-js/src/builtins/child_process.ts',
    1,
    'a disconnect to another process in this realm: the receiver’s loop, not the sender’s',
  ],
  [
    'packages/runtime-js/src/builtins/diagnostics_channel.ts',
    1,
    'Node’s `tracePromise` chains the caller’s promise',
  ],
  [
    'packages/runtime-js/src/builtins/fetch/platform.ts',
    2,
    'WHATWG streams: undici’s own promise jobs',
  ],
  [
    'packages/runtime-js/src/builtins/fs.ts',
    1,
    'rethrows, as uncaught, a throw inside a completion already delivered',
  ],
  [
    'packages/runtime-js/src/builtins/process-lifecycle-events.ts',
    4,
    'rethrows, as uncaught, a throw inside a callback already delivered; reads, after every realm `error` listener, whether a guest canceled a fatal’s report (`event.defaultPrevented`)',
  ],
  [
    'packages/runtime-js/src/builtins/process.ts',
    1,
    'the tick queue’s drain; `nextTick` refuses before it',
  ],
  ['packages/runtime-js/src/builtins/timers.ts', 1, 'a reference handed on, not a deferral'],
];

/** Hosts whose process ends at once: counted, not classified (burn-down). */
export const UNCLASSIFIED = {
  'packages/net/src/http/request.ts': 3,
  'packages/net/src/http/response.ts': 1,
  'packages/net/src/http/server.ts': 5,
  'packages/net/src/http/upgrade-socket.ts': 6,
  'packages/net/src/net.ts': 3,
  'packages/net/src/ws/bridge.ts': 3,
  'packages/net/src/ws/in-process.ts': 10,
  'packages/kernel/src/process-manager.ts': 5,
  'packages/kernel/src/worker-entry.ts': 1,
  'packages/workbench/src/glue/npm-shell-command.ts': 2,
  'packages/workbench/src/glue/run-foreground-child.ts': 1,
  'packages/workbench/src/glue/vfs-snapshot-port.ts': 2,
  'packages/workbench/src/workbench/internal/workbench-health-authority.ts': 1,
  'packages/workbench/src/workbench/open-workbench.ts': 3,
  'packages/workbench/src/workbench/project-terminal.ts': 1,
  'packages/workbench/src/workers/no-coi-toolchain-owner.ts': 1,
  'packages/workbench/src/workers/node-program-lifecycle.ts': 1,
  'packages/workbench/src/workers/owner-child-node-executor.ts': 1,
  'packages/workbench/src/workers/playground-project-authority.ts': 1,
  'packages/workbench/src/workers/pty-server.ts': 2,
  'packages/workbench/src/workers/resident-node-entry.ts': 1,
  'packages/workbench/src/workers/workbench-project-runtime.ts': 1,
};

const RAW = [
  /\b\w*[qQ]ueueMicrotask(?:Primordial)?\b|\benqueueMicrotask\b/g,
  /\bPromise\w*\.resolve\([^()]*\)\s*\.(?:then|finally|catch)\(|\bPromise\w*\.try\(/g,
  /\bawait\s+(?:null|undefined|0|Promise\w*\.resolve\(\))(?=\s*[;,)])/g,
];

/** Comments only: a deferral inside a string is not code anyone writes here. */
export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** The raw deferrals of one file. A line that declares an alias counts as its use does. */
export function rawDeferrals(source) {
  const code = stripComments(source);
  const hits = [];
  for (const line of code.split('\n')) {
    if (RAW[0].test(line)) {
      RAW[0].lastIndex = 0;
      const calls = line.match(/(?:[qQ]ueueMicrotask(?:Primordial)?|enqueueMicrotask)\b\s*\(/g);
      hits.push(...(calls ?? [line.trim()]));
    }
    RAW[0].lastIndex = 0;
  }
  for (const pattern of RAW.slice(1)) hits.push(...(code.match(pattern) ?? []));
  return hits;
}

const LISTED = [
  ...ALLOWED,
  ...Object.entries(UNCLASSIFIED).map(([file, count]) => [file, count, 'unclassified']),
];

export function checkDeferrals(counts, allowed = LISTED) {
  const problems = [];
  const expected = new Map(allowed.map(([file, count]) => [file, count]));
  for (const [file, count] of counts) {
    const want = expected.get(file) ?? 0;
    if (count > want)
      problems.push(
        `${file}: ${count} raw deferral(s), ${want} allowed — use packages/io/src/deferral.ts (tick / pool / task), or list a real promise job with its reason`,
      );
    else if (count < want)
      problems.push(`${file}: ${count} raw deferral(s), ${want} listed — shrink ALLOWED`);
  }
  for (const [file] of allowed)
    if (!counts.has(file)) problems.push(`${file}: listed but has none — drop it from ALLOWED`);
  return problems;
}

const GATE =
  /\b(?:deferTick|deferPool|deferTask|deferTickThenPool|deferDestroyTick|deferDraw|deferFill|admitTick|admitPool|admitTask|tickRefused|loopStopped|(?<!get )exiting)\(/g;
const GATE_HOMES = ['packages/io/src/deferral.ts', 'packages/io/src/streams/once-exiting.ts'];

/** Every gate call in `file` belongs to a site; every site says its cells or why it has none. */
export function checkSites(gates, sites = SITES) {
  const problems = [];
  const claimed = new Map();
  for (const { file, site, gates: count, cells, family, unreachable } of sites) {
    claimed.set(file, (claimed.get(file) ?? 0) + count);
    if (Object.keys(cells ?? {}).length === 0 && family === undefined && unreachable === undefined)
      problems.push(`${file}: site «${site}» has no differential cell and no reason`);
  }
  for (const file of new Set([...gates.keys(), ...claimed.keys()])) {
    const have = gates.get(file) ?? 0;
    const want = claimed.get(file) ?? 0;
    if (have !== want)
      problems.push(
        `${file}: ${have} gate call(s), ${want} claimed in tools/checks/deferral-sites.mjs — add the site with its cells`,
      );
  }
  return problems;
}

export function scanGates(repo) {
  const counts = new Map();
  for (const root of ['packages/runtime-js/src', 'packages/io/src', 'packages/isolate-guest/src'])
    for (const path of sources(join(repo, root))) {
      const file = relative(repo, path).replaceAll('\\', '/');
      if (GATE_HOMES.includes(file)) continue;
      const code = stripComments(readFileSync(path, 'utf8'));
      const count =
        (code.match(GATE) ?? []).length -
        (code.match(/export function (?:deferDraw|deferFill)\(/g) ?? []).length;
      if (count > 0) counts.set(file, count);
    }
  return counts;
}

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.ts$/.test(entry.name) && !/\.(?:test|bench|d)\.ts$/.test(entry.name)) yield path;
  }
}

export function scan(repo) {
  const counts = new Map();
  for (const root of ROOTS)
    for (const path of existsSync(join(repo, root)) ? sources(join(repo, root)) : []) {
      const count = rawDeferrals(readFileSync(path, 'utf8')).length;
      if (count > 0) counts.set(relative(repo, path).replaceAll('\\', '/'), count);
    }
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const problems = [...checkDeferrals(scan(repo)), ...checkSites(scanGates(repo))];
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  console.log(
    problems.length === 0 ? 'deferrals: OK (every raw deferral listed)' : 'deferrals: FAIL',
  );
  process.exit(problems.length === 0 ? 0 : 1);
}
