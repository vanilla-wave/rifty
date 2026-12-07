/**
 * The exit differential (PR #486 review rounds 2–6): every cell of `exit-differential-cells.ts`
 * in both lanes — `runCode` against `node -e`, a sandbox's `exec` (and the files it leaves)
 * against `node <file>` — equals live Node, or equals its pin exactly
 * (`exit-differential-pins.json`: `main`'s output, or — `main: 'differs'` — this host's,
 * where `main` was further from Node) and the pin is not Node's, so a declared cell that
 * drifts to a third value or turns Node's fails. Each pin needs an owner below.
 * `main`'s value per cell: `docs/backlog/distribution/reference/isolate-host-exit-differential.md`.
 *
 * Run as four files, one per part (`exit-differential-<part>.test.ts`): the lane's unit of
 * parallelism is the file, and 7173 serial rows in one were its floor (≈ 722 s on EPYC 7763). A
 * row runs as before: alone in its fork, live Node, then rifty. A part is a set of cell families
 * (the id's prefix): a new family lands in `places`.
 */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import {
  type Cell,
  type Lane,
  type Outcome,
  cells,
  runNode,
  runRifty,
} from './exit-differential-cells.ts';
import pins from './exit-differential-pins.json' with { type: 'json' };

const BEFORE_EXIT = "'beforeExit' is never emitted (process.md ❌)";
const QUEUED_AT_FATAL =
  'work queued at a fatal still runs; its status is the fatal’s (backlog/runtime-js/node-eval-queued-exit-overrides-pending-fatal)';
const FS_IN_LISTENER =
  'an fs call started inside an \'exit\' listener completes (the pool is joined after the listeners); Node leaves it undone (compat isolate-host.md "An fs operation in flight at the process end")';
const CLASS_NAME =
  "the TypeError of a read-only process._exiting names '#<NodeProcess>', Node '#<process>' (rifty's process class name); status and output are Node's";

const INTRINSICS =
  "an intrinsic a guest replaced around exit(): rifty's exit path reaches it, Node's reads primordials (compat isolate-host.md \"Guest code replacing JS intrinsics rifty's runtime uses\"; backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics)";

const POISONED_REPORT =
  "a fatal whose report meets a replaced intrinsic: the status is Node's, the text names the replacement's throw (or the run times out, as on main) (backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics)";

const TICK =
  "the tick order (backlog/runtime-js/next-tick-order-as-node): a tick queued from a microtask runs before the promise jobs queued earlier; live Node with rifty's ticks (fixtures/rifty-ticks.cjs) prints the same";
const LABEL =
  "rifty's Node error has no `[ERR_X]` label in its report (backlog/runtime-js/node-error-code-label)";
const COPIED =
  "the reason of a rejection is isolated-vm's copy (its class, props and symbol lost), and the copy reads `message` / `stack` through a Proxy's traps (backlog/distribution/isolate-host-rejection-reason-copy); `trapped` / `accessor` / `classGetter` / `messageToString` in an 'exit' listener are worse than main, declared";
const FORGED =
  "an exit-shaped value a guest throws is taken for rifty's exit signal, as on main (backlog/runtime-js/forgeable-process-exit-brand)";
const READ =
  "rifty reads a thrown value (its brand, its report) through a Proxy's traps and getters, or cannot read a revoked one (backlog/runtime-js/process-exit-signal-check-runs-guest-getter, fatal-report-proxy-traps)";
const LISTENER_TWICE =
  "a throw in an 'exit' listener of exit() with an 'uncaughtException' listener runs it twice in Node (backlog/runtime-js/process-exit-listener-effects)";
const NO_NAME =
  "dns.lookup('') calls back a NotImplementedError, as ever (the hostnames rifty answers: localhost and the two literal addresses); Node answers null and warns DEP0118";
const HOOK =
  "a guest Error.prepareStackTrace runs at a fatal's report where Node does not run it, or not where Node does (backlog/runtime-js/fatal-report-prepare-stack-trace-moment)";

/** Why a pinned cell is not Node's. */
function owner(key: string): string | undefined {
  const [cell = '', lane = ''] = key.split(' ');
  const [place = '', action = ''] = cell.split('/');
  if (/^thrown:\w*[rR]eject$/.test(place)) return COPIED;
  if (place.startsWith('thrown:') && action.startsWith('forged')) return FORGED;
  if (place === 'thrown:exitExplicit' && action.endsWith(':listeners')) return LISTENER_TWICE;
  if (place.startsWith('thrown:')) return READ;
  if (place === 'stream:cleared:iterating' && /^(?:resumeP|p)ushEnd$/.test(action)) return TICK;
  if (action === 'null-net-stubs:lookupEmpty') return NO_NAME;
  if (action === 'null-net-stubs:lookupUncaught' || action === 'util:callbackifyNullUncaught')
    return LABEL;
  if (place.startsWith('late:hook:')) return HOOK;
  if (place.startsWith('late:')) return QUEUED_AT_FATAL;
  if (place.startsWith('swap') && action === 'exit') return INTRINSICS;
  if (place.startsWith('poison:')) return POISONED_REPORT;
  if (place === 'beforeExit') return BEFORE_EXIT;
  if (place === 'readOnlyExit' || action === 'exit') return CLASS_NAME;
  if (action === 'fsDirect' && lane === '[file]') return FS_IN_LISTENER;
  if (place === 'fatal' && lane === '[e]') return QUEUED_AT_FATAL;
  return undefined;
}

const LANES: readonly Lane[] = ['e', 'file'];
const PINS = pins as Readonly<
  Record<string, { readonly observed: Outcome; readonly main: string }>
>;
const api = { runCode, createSandbox } as unknown as Parameters<typeof runRifty>[0];

const PARTS = ['attached', 'stream-site', 'thrown', 'places'] as const;
type Part = (typeof PARTS)[number];
const FAMILY_PART: Readonly<Record<string, Part>> = {
  attached: 'attached',
  stream: 'stream-site',
  site: 'stream-site',
  thrown: 'thrown',
  poison: 'thrown',
  late: 'thrown',
};
/** A cell's part: by its family (the id up to the first `:` or `/`), `places` by default. */
function partOf(cell: Pick<Cell, 'id'>): Part {
  const family = cell.id.split(/[:/]/)[0] ?? '';
  // own keys only: a family named `constructor` or `toString` would read Object.prototype's
  return Object.hasOwn(FAMILY_PART, family) ? (FAMILY_PART[family] as Part) : 'places';
}

/**
 * The rows of the part a file names (`exit-differential-<part>.test.ts`: its `import.meta.url`), so a
 * file can run no other part; each part checks that every part has its file (a lost file reds the
 * others); `places` also carries the file-stream rows.
 */
export function exitDifferential(file: string): void {
  const part = PARTS.find((p) => file.endsWith(`/exit-differential-${p}.test.ts`));
  if (part === undefined) throw new Error(`${file} names no exit-differential part`);
  describe('the exit differential: each place × action equals Node, or its pin (PR #486)', () => {
    it('each part has its file, and no other file is a part', () => {
      const here = readdirSync(new URL('.', import.meta.url));
      expect(here.filter((f) => /^exit-differential.*\.test\.ts$/.test(f)).sort()).toEqual(
        PARTS.map((p) => `exit-differential-${p}.test.ts`).sort(),
      );
    });
    differentialRows(part);
  });
  if (part === 'places') fileStreamRows();
}

function differentialRows(part: Part): void {
  for (const { id, code, fullStderr, lanes = LANES } of cells().filter((c) => partOf(c) === part)) {
    for (const lane of lanes) {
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
}

function fileStreamRows(): void {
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
}
