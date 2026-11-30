#!/usr/bin/env node
/**
 * Deferral ratchet (ADR-0557, PR #486): in `packages/runtime-js/src/builtins` and
 * `packages/io/src` work that in Node is a tick, a thread-pool or a background-task completion
 * goes through `packages/io/src/deferral.ts`, which refuses it once the process is exiting. A
 * raw microtask there runs after `'exit'` and can set a status Node never reads. Each raw one
 * left is a real promise job, or not a deferral, with its reason here; counts are exact.
 *
 * Detector: a regex scan of code with comments and strings' line noise stripped, not an AST —
 * the identifier `queueMicrotask` (aliases ending in it included), `Promise.resolve(…).then(`,
 * `await null|undefined|0|Promise.resolve()`. It does not see a promise the code builds another
 * way; what those settle from is the review's, not this check's.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOTS = ['packages/runtime-js/src/builtins', 'packages/io/src'];

/** File → the raw deferrals it keeps, and why each is none of the three kinds. */
export const ALLOWED = [
  ['packages/io/src/deferral.ts', 4, 'the helper itself'],
  [
    'packages/io/src/streams/pipeline.ts',
    2,
    'detaches rifty’s own error absorbers; runs no guest code',
  ],
  [
    'packages/io/src/streams/readable.ts',
    4,
    'the four coalesced stream steps; each latches its flag only after `tickRefused()`, read once as Node reads `_exiting` once',
  ],
  [
    'packages/io/src/streams/writable.ts',
    1,
    'no registered `process`: a bare io host, otherwise `process.nextTick`',
  ],
  [
    'packages/runtime-js/src/builtins/child_process-exec.ts',
    1,
    'a message to another process in this realm: the receiver’s loop, not the sender’s',
  ],
  [
    'packages/runtime-js/src/builtins/child_process.ts',
    3,
    'a message, signal or disconnect to another process in this realm: the receiver’s loop, not the sender’s',
  ],
  [
    'packages/runtime-js/src/builtins/diagnostics_channel.ts',
    1,
    'Node’s `tracePromise` chains the caller’s promise',
  ],
  [
    'packages/runtime-js/src/builtins/events.ts',
    2,
    'Node’s `addAbortListener` calls `queueMicrotask`',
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
    3,
    'rethrows, as uncaught, a throw inside a callback already delivered',
  ],
  [
    'packages/runtime-js/src/builtins/process.ts',
    1,
    'the tick queue’s drain; `nextTick` refuses before it',
  ],
  ['packages/runtime-js/src/builtins/timers.ts', 1, 'a reference handed on, not a deferral'],
];

const RAW = [
  /\b\w*[qQ]ueueMicrotask(?:Primordial)?\b|\benqueueMicrotask\b/g,
  /\bPromise\w*\.resolve\([^()]*\)\s*\.then\(/g,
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

export function checkDeferrals(counts, allowed = ALLOWED) {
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
    for (const path of sources(join(repo, root))) {
      const count = rawDeferrals(readFileSync(path, 'utf8')).length;
      if (count > 0) counts.set(relative(repo, path).replaceAll('\\', '/'), count);
    }
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkDeferrals(scan(fileURLToPath(new URL('../..', import.meta.url))));
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  console.log(
    problems.length === 0 ? 'deferrals: OK (every raw deferral listed)' : 'deferrals: FAIL',
  );
  process.exit(problems.length === 0 ? 0 : 1);
}
