/**
 * The exit differential (PR #486 review round 2): every cell of `exit-differential-cells.ts`
 * in both lanes — `runCode` against `node -e`, a sandbox's `exec` against `node <file>` —
 * equals live Node, or is declared below (`it.fails`: a declared cell that turns Node's
 * fails until promoted). `main`'s value per cell, measured once:
 * `docs/backlog/distribution/reference/isolate-host-exit-differential.md`.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { type Observed, cells, observe } from './exit-differential-cells.ts';

type Lane = 'e' | 'file';

const BEFORE_EXIT = "'beforeExit' is never emitted (process.md ❌)";
const SYNC_DATA =
  "a stream written in an 'exit' listener after exit() or a fatal: Node emits 'data' synchronously, rifty flows in a microtask after the terminal and its output is dropped (backlog/runtime-js/readable-steps-on-microtasks)";
const FRESH_STREAM =
  'a stream first piped or iterated at exit flows; Node never reads it (its first read, a tick, is refused once _exiting) (backlog/runtime-js/readable-steps-on-microtasks)';
const QUEUED_AT_FATAL =
  'work queued at a fatal still runs (backlog/runtime-js/node-eval-queued-exit-overrides-pending-fatal)';
const LISTENER_AT_FATAL =
  "an 'exit' listener's exitCode after a fatal is not the status; Node takes it (backlog/runtime-js/process-exit-listener-effects)";

/** Cells where this host is not Node's: `<id> [<lane>]` → owner; `main` reads the same. */
const DECLARED: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    [
      'write',
      'end',
      'push',
      'pipe',
      'iterate',
      'fromData',
      'tick',
      'microtask',
      'immediate',
      'fsCallback',
      'reject',
      'exitCode',
      'exit',
      'clearFlag',
    ].flatMap((a) => [
      [`beforeExit/${a} [e]`, BEFORE_EXIT],
      [`beforeExit/${a} [file]`, BEFORE_EXIT],
    ]),
  ),
  'explicit/write [e]': SYNC_DATA,
  'explicit/write [file]': SYNC_DATA,
  'explicit/end [e]': SYNC_DATA,
  'explicit/end [file]': SYNC_DATA,
  'fatal/write [file]': SYNC_DATA,
  'fatal/end [file]': SYNC_DATA,
  'fatal/push [file]': SYNC_DATA,
  'natural/pipe [e]': FRESH_STREAM,
  'natural/pipe [file]': FRESH_STREAM,
  'flagged/pipe [e]': FRESH_STREAM,
  'flagged/pipe [file]': FRESH_STREAM,
  'fatal/pipe [e]': QUEUED_AT_FATAL,
  'fatal/iterate [e]': QUEUED_AT_FATAL,
  'fatal/microtask [e]': QUEUED_AT_FATAL,
  'fatal/exitCode [e]': LISTENER_AT_FATAL,
  'fatal/clearFlag [e]': LISTENER_AT_FATAL,
};

function nodeRun(code: string, lane: Lane): Observed {
  if (lane === 'e') {
    const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 10_000 });
    return observe({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status });
  }
  const dir = mkdtempSync(join(tmpdir(), 'exit-diff-'));
  try {
    writeFileSync(join(dir, 'p.js'), code);
    const r = spawnSync(process.execPath, ['p.js'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10_000,
    });
    return observe({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function riftyRun(code: string, lane: Lane): Promise<Observed | { termination?: string }> {
  if (lane === 'e') {
    const r = await runCode(code, { timeoutMs: 5000 });
    return r.exitCode === null ? { termination: r.termination } : observe(r);
  }
  const sb = await createSandbox();
  try {
    await sb.writeFile('p.js', code);
    const r = await sb.exec('p.js', { timeoutMs: 5000 });
    return r.exitCode === null ? { termination: r.termination } : observe(r);
  } finally {
    await sb.destroy();
  }
}

describe('the exit differential: each place × action equals Node (PR #486)', () => {
  for (const { id, code } of cells()) {
    for (const lane of ['e', 'file'] as const) {
      const key = `${id} [${lane}]`;
      const declared = DECLARED[key];
      const test = declared === undefined ? it : it.fails;
      test(declared === undefined ? key : `${key} — declared: ${declared}`, async () => {
        expect(await riftyRun(code, lane)).toEqual(nodeRun(code, lane));
      });
    }
  }
});
