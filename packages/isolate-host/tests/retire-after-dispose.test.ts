/**
 * The retire judgement right after a worker's own `dispose()` (ADR-0572 §1, Corrections 2026-12-03):
 * isolated-vm may free the disposed isolate later, on its pool thread, so a read then is high by what
 * is about to go. The real worker over its wire; the OS boundary (its RSS reads and when the isolate is
 * freed) supplied by a preload (`fixtures/late-free`), the watchdog only on SIGUSR2.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { KIND } from '../src/protocol.ts';
import { MANUAL_CLOCK, Wire } from './wire.ts';

const LATE_FREE = new URL('./fixtures/late-free/late-free.mjs', import.meta.url);
/** A worker whose RSS reads are `extraMiB` higher for `holdMs` after each `dispose()` (or a SIGUSR1). */
function worker(params: Record<string, string>): Wire {
  const preload = new URL(LATE_FREE);
  for (const [k, v] of Object.entries(params)) preload.searchParams.set(k, v);
  console.log('PRELOAD', preload.href, MANUAL_CLOCK);
  const wire = new Wire(['--import', pathToFileURL(MANUAL_CLOCK).href, '--import', preload.href]);
  wires.push(wire);
  return wire;
}
/** The frames of `wire` as `kind:call`, the retire (call 0) included, in order. */
const order = (wire: Wire): string[] =>
  wire.frames.map((f) => `${Object.entries(KIND).find(([, k]) => k === f.kind)?.[0]}:${f.call}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const wires: Wire[] = [];
afterEach(() => {
  for (const w of wires.splice(0)) w.child.kill('SIGKILL');
});

describe('a read over 256 MiB right after the worker disposed an isolate (ADR-0572 §1)', () => {
  it('is not a retirement when the isolate is freed within the wait', async () => {
    const wire = worker({ extraMiB: '512', holdMs: '30', from: 'dispose' });
    wire.run(1, 'console.log(1)', 32);
    await wire.left(1);
    await sleep(300);
    wire.run(2, 'console.log(2)', 32);
    await wire.left(2);
    expect({ frames: order(wire), exit: wire.exit }).toEqual({
      frames: ['output:1', 'exit:1', 'gone:1', 'output:2', 'exit:2', 'gone:2'],
      exit: undefined,
    });
  }, 30_000);

  it('retires the worker when it never is, after the run’s frames; a call placed meanwhile runs', async () => {
    const wire = worker({ extraMiB: '512', holdMs: 'forever', from: 'dispose' });
    wire.run(1, 'console.log(1)', 32);
    await wire.left(1);
    wire.run(2, 'console.log(2)', 32);
    await wire.until(KIND.retire, 0);
    await wire.left(2);
    expect(order(wire)).toEqual([
      'output:1',
      'exit:1',
      'gone:1',
      'retire:0',
      'output:2',
      'exit:2',
      'gone:2',
    ]);
  }, 30_000);

  it('under the line: no re-read', async () => {
    const log = join(mkdtempSync(join(tmpdir(), 'late-free-')), 'reads');
    const wire = worker({ extraMiB: '0', holdMs: '0', from: 'dispose', log });
    wire.run(1, 'console.log(1)', 32);
    await wire.left(1);
    await sleep(300);
    // The judgement in `report`, then `leave`'s sample and its second one once the isolate went.
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(3);
    expect(order(wire)).toEqual(['output:1', 'exit:1', 'gone:1']);
  }, 30_000);
});

describe('a watchdog sample of an idle worker over 256 MiB, not after a dispose (ADR-0563 §5)', () => {
  it('retires it at once, even if the read would fall a moment later', async () => {
    const wire = worker({ extraMiB: '512', holdMs: '60', from: 'signal' });
    wire.run(1, 'console.log(1)', 32);
    await wire.left(1);
    await sleep(300);
    const pid = wire.child.pid as number;
    process.kill(pid, 'SIGUSR1');
    process.kill(pid, 'SIGUSR2');
    await Promise.race([wire.until(KIND.retire, 0), sleep(5_000)]);
    expect(order(wire)).toEqual(['output:1', 'exit:1', 'gone:1', 'retire:0']);
  }, 30_000);
});
