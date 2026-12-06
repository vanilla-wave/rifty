/**
 * The guest build's tick queue (ADR-0587): runtime-js's `nextTick` queue, drained as Node's callback
 * scope closes (`src/guest/tick-loop.ts`) instead of by a microtask, `runNodeCallback` and io's pool
 * and task completions such a scope, and no `Promise.prototype.then` patch — in this bundle alone; every other host keeps runtime-js as
 * written. An anchor not found exactly once fails the build.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BUILTINS = `${ROOT}packages/runtime-js/src/builtins/`;
const PROCESS = `${BUILTINS}process.ts`;
const LIFECYCLE = `${BUILTINS}process-lifecycle-events.ts`;
const TICK_LOOP = `${ROOT}packages/isolate-guest/src/guest/tick-loop.ts`;
const DEFERRAL = `${ROOT}packages/io/src/deferral.ts`;

function cut(text, anchor) {
  const parts = text.split(anchor);
  if (parts.length !== 2)
    throw new Error(`guest bundle: ${JSON.stringify(anchor)} found ${parts.length - 1} times`);
  return parts;
}

const ARM = '  if (nextTickQueue.length === 1) {\n    queueMicrotask(drainNextTicks);\n  }\n';
const PATCH = '  patchPromiseForNextTick();\n  (globalThis as unknown as { process: NodeProcess })';
const PATCHER = 'export function patchPromiseForNextTick(): void {\n';
const PATCHER_END = '\n}\n\nexport type { NodeStdin }';
const REFUSED =
  "  throw new Error('isolate guest: its ticks are the host loop (next-tick-loop.mjs), no then patch');";
const BIND = `import { bindTickQueue, firstTickQueued } from '${TICK_LOOP}';\nbindTickQueue(drainNextTicks);\n`;

/**
 * process.ts with the scope's drain in place of the microtask (a first tick tells the loop) and of
 * the `then` patch; the patch's other caller (the in-realm `child_process` script, unreachable under
 * the guest's loud `child_process`) throws.
 */
export function withHostTicks(text) {
  const unarmed = cut(text, ARM).join('  if (nextTickQueue.length === 1) firstTickQueued();\n');
  const unpatched = cut(unarmed, PATCH).join(
    '  (globalThis as unknown as { process: NodeProcess })',
  );
  const [head, rest] = cut(unpatched, PATCHER);
  const [, tail] = cut(rest, PATCHER_END);
  return `${head}${PATCHER}${REFUSED}${PATCHER_END}${tail}${BIND}`;
}

const CALL = `  try {
    callback(...args);
  } catch (error) {
    queueMicrotaskPrimordial(() => {
      throw error;
    });
  }
`;

/**
 * process-lifecycle-events.ts with `runNodeCallback` a callback scope: an fs completion the runtime
 * delivers from a promise job is Node's callback from the loop, its ticks before its microtasks.
 */
export function withCallbackScope(text) {
  const indented = CALL.replace(/^/gm, '  ');
  return `${cut(text, CALL).join(`  callbackScope(() => {\n${indented}  });\n`)}import { callbackScope } from '${TICK_LOOP}';\n`;
}

const SCOPED = [
  'export const deferPool = (run: Run, inCall?: Run): void => defer(run, ',
  'export const deferTask = (run: Run, owner?: unknown): void => defer(run, ',
  'export const deferTickThenPool = (run: Run): void => defer(run, ',
];

/**
 * io's deferral.ts with a pool or task completion (Node's loop turn by its own definition) a callback
 * scope: every runtime site delivering one, not just those that call `runNodeCallback`.
 */
export function withScopedTurns(text) {
  let out = text;
  for (const anchor of SCOPED)
    out = cut(out, anchor).join(anchor.replace('defer(run, ', 'defer(scoped(run), '));
  return `${out}function scoped(run: Run): Run {\n  return typeof run === 'function' ? () => callbackScope(run) : run;\n}\nimport { callbackScope } from '${TICK_LOOP}';\n`;
}

const PATCHES = new Map([
  [PROCESS, withHostTicks],
  [LIFECYCLE, withCallbackScope],
  [DEFERRAL, withScopedTurns],
]);

export const nextTickLoop = {
  name: 'next-tick-loop',
  setup(build) {
    const reached = new Set();
    build.onStart(() => {
      reached.clear();
    });
    build.onLoad({ filter: /(?:process(?:-lifecycle-events)?|deferral)\.ts$/ }, ({ path }) => {
      const patch = PATCHES.get(path);
      if (patch === undefined) return undefined;
      reached.add(path);
      return { contents: patch(readFileSync(path, 'utf8')), loader: 'ts' };
    });
    build.onEnd(({ errors }) => {
      const missed = [...PATCHES.keys()].filter((path) => !reached.has(path));
      if (errors.length === 0 && missed.length > 0)
        throw new Error(`guest bundle: the tick queue did not meet ${missed.join(', ')}`);
    });
  },
};
