/**
 * The exit differential (PR #486 review rounds 2–4): every cell of `exit-differential-cells.ts`
 * in both lanes — `runCode` against `node -e`, a sandbox's `exec` (and the files it leaves)
 * against `node <file>` — equals live Node, or equals its pin exactly
 * (`exit-differential-pins.json`: `main`'s output, or — `main: 'differs'` — this host's,
 * where `main` was further from Node) and the pin is not Node's, so a declared cell that
 * drifts to a third value or turns Node's fails. Each pin needs an owner below.
 * `main`'s value per cell: `docs/backlog/distribution/reference/isolate-host-exit-differential.md`.
 */
import { describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { type Lane, type Outcome, cells, runNode, runRifty } from './exit-differential-cells.ts';
import pins from './exit-differential-pins.json' with { type: 'json' };

const BEFORE_EXIT = "'beforeExit' is never emitted (process.md ❌)";
const SYNC_DATA =
  "a stream written in an 'exit' listener after exit() or a fatal: Node emits 'data' synchronously, rifty flows in a microtask after the terminal and its output is dropped (backlog/runtime-js/readable-steps-on-microtasks)";
const FRESH_STREAM =
  'a stream first piped at exit flows; Node never reads it (a fresh stream has kSync set and only buffers) (backlog/runtime-js/readable-steps-on-microtasks)';
const QUEUED_AT_FATAL =
  'work queued at a fatal still runs; its status is the fatal’s (backlog/runtime-js/node-eval-queued-exit-overrides-pending-fatal)';
const FS_IN_LISTENER =
  'an fs call started inside an \'exit\' listener completes (the pool is joined after the listeners); Node leaves it undone (compat isolate-host.md "An fs operation in flight at the process end")';
const CLASS_NAME =
  "the TypeError of a read-only process._exiting names '#<NodeProcess>', Node '#<process>' (rifty's process class name); status and output are Node's";

const INTRINSICS =
  "an intrinsic a guest replaced around exit(): rifty's exit path reaches it, Node's reads primordials (compat isolate-host.md \"Guest code replacing JS intrinsics rifty's runtime uses\"; backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics)";

/** Why a pinned cell is not Node's. */
function owner(key: string): string | undefined {
  const [cell = '', lane = ''] = key.split(' ');
  const [place = '', action = ''] = cell.split('/');
  if (place.startsWith('swap') && action === 'exit') return INTRINSICS;
  if (place === 'beforeExit') return BEFORE_EXIT;
  if (place === 'readOnlyExit' || action === 'exit') return CLASS_NAME;
  if (action === 'fsDirect' && lane === '[file]') return FS_IN_LISTENER;
  if (
    (place === 'explicit' && (action === 'write' || action === 'end')) ||
    (place === 'fatal' && lane === '[file]')
  )
    return SYNC_DATA;
  if (action === 'pipe' && (place === 'natural' || place === 'flagged')) return FRESH_STREAM;
  if (place === 'fatal' && lane === '[e]') return QUEUED_AT_FATAL;
  return undefined;
}

const PINS = pins as Readonly<
  Record<string, { readonly observed: Outcome; readonly main: string }>
>;
const api = { runCode, createSandbox } as unknown as Parameters<typeof runRifty>[0];

describe('the exit differential: each place × action equals Node, or its pin (PR #486)', () => {
  for (const { id, code, fullStderr } of cells()) {
    for (const lane of ['e', 'file'] as const satisfies readonly Lane[]) {
      const key = `${id} [${lane}]`;
      const pin = PINS[key];
      it(pin === undefined ? key : `${key} — pinned: ${owner(key) ?? 'NO OWNER'}`, async () => {
        const node = runNode(code, lane, fullStderr);
        const here = await runRifty(api, code, lane, fullStderr);
        if (pin === undefined) {
          expect(here).toEqual(node);
          return;
        }
        expect(owner(key), 'a pinned cell needs an owner').toBeDefined();
        expect(pin.observed, 'a pin must not be Node’s: drop it').not.toEqual(node);
        expect(here).toEqual(pin.observed);
      });
    }
  }
});

describe("a file stream written in an 'exit' listener (PR #486 review round 5)", () => {
  // Not a cell: Node's own write races its process end (`f` is 'x' or ''). Ours never loses it.
  const open = "const fs = require('fs'); const ws = fs.createWriteStream('f');";
  for (const [name, code, files] of [
    ['write', `${open} process.on('exit', () => { ws.write('x') });`, { f: 'x' }],
    ['end', `${open} process.on('exit', () => { ws.end('x') });`, { f: 'x' }],
    [
      'a new stream opens nothing, as in Node',
      "process.on('exit', () => { require('fs').createWriteStream('f').end('x') });",
      {},
    ],
  ] as const)
    it(name, async () => {
      expect(await runRifty(api, code, 'file')).toEqual({
        stdout: '',
        stderr: '',
        exitCode: 0,
        files,
      });
    });
});
