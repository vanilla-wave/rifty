/**
 * ADR-0563 §5 admission: a worker's RSS ceiling counts from what it holds when it goes from
 * idle to busy, so a call is never killed (and rerun) for RSS a finished run left resident.
 * The case: the consumer places a call in a slot freed while the worker still ran another;
 * its request reaches the worker only after that run ended (at template scale a ~160 MB request
 * line is still in the pipe), so the worker admits it idle, holding the finished run's garbage.
 * Here the real worker (`dist/child.js`) is driven over its wire (`src/protocol.ts`) to fix
 * that order: the second request is written once the first run has left. What a run left resident
 * is supplied at the OS boundary (`fixtures/os-rss`); bytes the worker holds (a request or state
 * arriving) are real. Its watchdog samples on SIGUSR2 only, each read seen as the worker took it.
 */
import type { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { KIND, rssCeilingBytes } from '../src/protocol.ts';
import { FRAMES, consumer } from './support.ts';
import { MANUAL_CLOCK, MiB, Wire } from './wire.ts';

/** `mib` MiB of `char` into the request line being written. */
function writeMiB(wire: Wire, mib: number, char = 'x'): void {
  const piece = char.repeat(MiB);
  for (let i = 0; i < mib; i++) wire.write(piece);
}

/** Code that holds `steps` × 10 MiB of wasm pages, really touched, prints `grew`, then waits. */
const grows = (steps: number): string =>
  `const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); for (let k = 0; k < ${steps}; k++) { m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1 } console.log('grew'); setTimeout(() => m, 2 ** 30)`;
/** What an idle worker holds beside a state arriving, either way, at most (MiB). */
const BESIDE = 12;
/** `fixtures/late-free`: every RSS read of the worker 512 MiB over the real one, from its start. */
const LATE_FREE_FROM_START = new URL(
  './fixtures/late-free/late-free.mjs?extraMiB=512&holdMs=forever&from=start',
  import.meta.url,
).href;

/**
 * Consumer code (after a `holds(head)`), with `FRAMES`: the first request `holds` matches kept in
 * this consumer's socket, as a large request still in the pipe would be, until `held()`.
 */
const SEEN = `${FRAMES}
      const write = Socket.prototype.write;
      let held;
      Socket.prototype.write = function (chunk, ...rest) {
        // The pool writes bytes (PR #489): judge a request by its head.
        const head = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('latin1', 0, 128) : '';
        if (held === undefined && holds(head)) {
          held = () => write.call(this, chunk, ...rest);
          return true;
        }
        return write.call(this, chunk, ...rest);
      };`;

const wires: Wire[] = [];
afterEach(() => {
  for (const w of wires.splice(0)) w.child.kill('SIGKILL');
});

/** A real worker whose RSS reads cross `fixtures/os-rss`, its watchdog sampling only on SIGUSR2. */
function osWorker(): Wire {
  const wire = new Wire(['--import', MANUAL_CLOCK], { os: true });
  wires.push(wire);
  return wire;
}
/** A call that prints `a`, then waits until cancelled. */
const WAITS = "console.log('a'); setTimeout(() => {}, 2 ** 30)";
const cancel = (wire: Wire, call: number): void =>
  wire.write(`${JSON.stringify({ type: 'cancel', call })}\n`);

/**
 * Call 1 (`memoryLimitMb` 1024) runs and ends with its worker reading 1 GiB over the OS's (supplied
 * before it starts: its end settles, then samples idle, on that read): what a
 * run can leave resident (a 96 MiB request's garbage measured ≥ 400 MiB RSS on linux-x64, for
 * seconds or less as GC goes). Supplied at the OS boundary (`fixtures/os-rss`): the worker's
 * judgement, not when its garbage goes, decides. Resolves once call 1 has left.
 */
async function afterALeftover(): Promise<Wire> {
  const wire = osWorker();
  await wire.supply(1024);
  wire.run(1, 'console.log(1)', 1024);
  await wire.left(1);
  return wire;
}

describe('the RSS ceiling counts from what the worker holds when it goes busy (ADR-0563 §5)', () => {
  it('a call admitted after the earlier run ended is not killed for the RSS that run left resident', async () => {
    const wire = await afterALeftover();
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    wire.run(2, WAITS, 64);
    await wire.until(KIND.output, 2);
    // The watchdog's read while call 2 runs is over call 2's own ceiling (256 + 3 × 64 MiB), ≥ 2 × it.
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([64]));
    cancel(wire, 2);
    await wire.left(2);
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: ['output:2=a\n', 'exit:2=1', 'gone:2'],
      exit: undefined,
    });
  }, 60_000);

  it('on the real reading: output its consumer has not read, held by the worker as call 1 ends, does not kill the next call', async () => {
    const wire = osWorker();
    // The consumer stops reading frames: what call 1 prints stays queued in the worker, live until
    // read. Call 1 prints 768 MiB, 8 MiB a turn.
    const held = 768;
    wire.holdFrames();
    wire.write(
      `${JSON.stringify({ type: 'run', call: 1, code: `const s = new Uint8Array(${8 * MiB}).fill(120); let i = 0; const step = () => { if (i++ < ${held / 8}) { process.stdout.write(s); setImmediate(step) } }; step()`, memoryLimitMb: 1024, maxOutputBytes: (held + 1) * MiB })}\n`,
    );
    // Its end: the worker's first read (no sample before). Over 256 MiB it settles, stdin paused,
    // then samples idle; call 2's request is read after.
    await wire.read(1);
    wire.run(2, WAITS, 32);
    // Then call 3's line, all but its end: 16 MiB, past any socket buffer, so once the worker holds
    // all of it but what the pipe holds, call 2 was read whole and joined.
    wire.write('{"type":"run","call":3,"code":"console.log(3)//');
    writeMiB(wire, 16);
    await wire.flushed();
    // The watchdog's read while call 2 runs, those bytes still queued (≥ 768 + the worker's own):
    // over call 2's own ceiling (256 + 3 × 32 MiB), ≥ 2 × it.
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([32]));
    wire.write(`","memoryLimitMb":256,"maxOutputBytes":${MiB}}\n`);
    wire.releaseFrames();
    await wire.until(KIND.output, 2);
    cancel(wire, 2);
    await wire.left(2);
    await wire.left(3);
    const printed = wire.frames
      .filter((f) => f.kind === KIND.output && f.call === 1)
      .reduce((n, f) => n + f.payload.byteLength - 2, 0);
    const at = (kind: number, call: number): number =>
      wire.frames.findIndex((f) => f.kind === kind && f.call === call);
    // Call 1 left before call 2 joined; still over 256 MiB once settled, the worker retired between
    // them (decided before its stdin resumed); calls 2 and 3 run there side by side, each in order.
    expect({
      printed,
      first: wire.trace((f) => !(f.kind === KIND.output && f.call === 1)).slice(0, 2),
      retired:
        at(KIND.gone, 1) >= 0 &&
        at(KIND.gone, 1) < at(KIND.retire, 0) &&
        at(KIND.retire, 0) < at(KIND.output, 2),
      2: wire.trace((f) => f.call === 2),
      3: wire.trace((f) => f.call === 3),
      exit: wire.exit,
    }).toEqual({
      printed: held * MiB,
      first: ['exit:1=0', 'gone:1'],
      retired: true,
      2: ['output:2=a\n', 'exit:2=1', 'gone:2'],
      3: ['output:3=3\n', 'exit:3=0', 'gone:3'],
      exit: undefined,
    });
  }, 60_000);

  it('on that worker a call growing past its own allowance still loses the worker', async () => {
    const wire = await afterALeftover();
    expect(wire.trace()).toEqual(['output:1=1\n', 'exit:1=0', 'gone:1']);
    // 700 MiB of wasm pages, really touched, at memoryLimitMb 64: 3.6 × its allowance of 3 × 64 MiB.
    wire.run(2, grows(70), 64);
    await wire.until(KIND.output, 2);
    await wire.sample();
    await wire.left(2);
    // A shared worker blames nobody: no terminal frame, the worker killed itself.
    expect({ trace: wire.trace().slice(3), exit: wire.exit }).toEqual({
      trace: ['output:2=grew\n'],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);
});

describe('a call pays for its own request, and only for it (ADR-0563 §5)', () => {
  it('a call’s own request counts against its own ceiling: alone past it, the worker is lost', async () => {
    const wire = osWorker();
    // A field the worker parses and keeps with the request (a `code` that size would need an
    // isolate of > 8 × it): 384 Mi characters, one above U+00FF, so 768 MiB held (a line's decoded
    // text, so its parse, stays under V8's ~512 Mi-character string); the call waits.
    wire.write(`{"type":"run","call":1,"code":${JSON.stringify(WAITS)},"pad":"中`);
    writeMiB(wire, 384);
    wire.write(`","memoryLimitMb":40,"maxOutputBytes":${MiB}}\n`);
    await wire.until(KIND.output, 1);
    // The watchdog's read while it runs (≥ 768 MiB + the worker's own): over its ceiling (256 +
    // 3 × 40 MiB), ≥ 2 × it. A base read as it joined (that request included) would keep the worker:
    // the read since then grows by its isolate (≈ 54 MiB), under 3 × 40.
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([40]));
    await wire.left(1);
    // A shared worker blames nobody: no terminal frame, the worker killed itself.
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n'],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);

  it('a request still arriving is no call’s: it does not lose its busy neighbour’s worker', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    // The next line, all but its end: 500 MiB held by the worker as a partial line (JSON whitespace,
    // so that once whole its parse keeps none of it; a line stays under V8's ~512 Mi-character
    // string). It is call 1's cancel.
    wire.write('{"type":"cancel",');
    writeMiB(wire, 500, ' ');
    await wire.flushed();
    // The watchdog's read, with those bytes (≈ 620 MiB): over call 1's ceiling (256 + 3 × 16 MiB),
    // ≥ 2 × it.
    expect(await wire.sample()).toBeGreaterThan(rssCeilingBytes([16]));
    wire.write('"call":1}\n');
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);
});

describe("a sandbox run's state still arriving is no call's (ADR-0563 §5)", () => {
  // Whole, that they count against their own call's ceiling has no real row: backlog
  // `distribution/isolate-host-own-request-real-row-hold-point`.
  it('its bytes, held as read, do not lose its busy neighbour’s worker; whole, they go to their own call', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    // A 576 MiB state; all but its last MiB arrive and are held.
    const state = 576;
    const request = wire.sandbox(2, 4096, state * MiB);
    wire.write(request.bytes);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < state - 1; i++) wire.write(piece);
    await wire.flushed();
    // The watchdog's read, with those bytes (≈ 690 MiB): over call 1's ceiling (256 + 3 × 16 MiB), ≥ 2 × it.
    const held = (await wire.sample()) ?? 0;
    expect(held).toBeGreaterThan(rssCeilingBytes([16]));
    // The operator's bound (README §API), at its value: a live call at 16 (S ≈ 0: it waits) and Q,
    // the bytes of the request arriving. Without them its text would say 304 MiB here.
    expect(held).toBeLessThan(rssCeilingBytes([16]) + state * MiB);
    wire.write(piece);
    wire.write(request.line);
    await wire.left(2);
    cancel(wire, 1);
    await wire.left(1);
    // Not a snapshot: its restore is refused (no guest code ran); call 1 ran until cancelled.
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'refused:2', 'exit:2=1', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 90_000);
});

describe("a template's pack still arriving is no call's (ADR-0563 §5, ADR-0572 §1)", () => {
  it('arriving at an idle worker, it is not the next call’s base: that call, past its own ceiling, loses the worker', async () => {
    const wire = osWorker();
    // A template's pack (raw bytes, as a state's: held in one buffer as read), all of it but what the
    // pipe holds arrived at an idle worker; the watchdog samples there.
    const pack = 1024;
    wire.write(`${JSON.stringify({ type: 'bytes', bytes: pack * MiB })}\n`);
    const piece = new Uint8Array(MiB).fill(7);
    for (let i = 0; i < pack; i++) wire.write(piece);
    await wire.flushed();
    await wire.sample();
    // Whole, it is held (H: left out of every read); then call 1 at 16 MiB holds 580 MiB of wasm
    // pages, really touched (wasm counts in no isolate's memoryLimit), and waits.
    wire.write(`${JSON.stringify({ type: 'template', key: 'k' })}\n`);
    wire.run(1, grows(58), 16);
    await wire.until(KIND.output, 1);
    // The watchdog's read less the pack (≈ 700 MiB): over call 1's ceiling (256 + 3 × 16 MiB), ≥ 2 ×
    // it. A base that took the pack as left by finished calls (≥ 1024 MiB + the worker's own) would
    // keep the worker.
    expect(((await wire.sample()) ?? 0) - pack * MiB).toBeGreaterThan(rssCeilingBytes([16]));
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=grew\n'],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);
});

describe('what a worker holds of a state still arriving is its bytes and nothing else (ADR-0563 §5)', () => {
  it('300 MiB of a state held by an idle worker: its RSS is those bytes over what it held before, not the read buffers they came in', async () => {
    const wire = osWorker();
    const state = 301;
    wire.write(wire.sandbox(1, 1024, state * MiB).bytes);
    const piece = new Uint8Array(MiB).fill(7);
    // Its first MiB, past the pipe's buffer: the worker reads. Its own RSS then, as it read it.
    wire.write(piece);
    await wire.flushed();
    const before = (await wire.sample()) ?? 0;
    for (let i = 1; i < state - 1; i++) wire.write(piece);
    await wire.flushed();
    // Only its bytes are pending (they are no call's): a byte beside them counts against whoever runs here.
    const beside = ((await wire.sample()) ?? 0) - before - (state - 2) * MiB;
    expect(beside).toBeGreaterThan(-BESIDE * MiB);
    expect(beside).toBeLessThan(BESIDE * MiB);
  }, 60_000);
});

describe('a request cut by the end of stdin (its consumer gone)', () => {
  it("a sandbox run whose state's bytes stop midway never runs: no frame, the worker ends", async () => {
    const sb = await createSandbox();
    await sb.writeFile('a.js', "console.log('ran')");
    const state = await sb.snapshot();
    await sb.destroy();
    const request = new Wire();
    wires.push(request);
    const { bytes, line } = request.sandbox(1, 128, state.byteLength);
    // Whole, the same request runs: the cut alone is what stops it.
    const whole = request;
    whole.write(bytes);
    whole.write(state);
    whole.write(line);
    await whole.left(1);
    expect(whole.trace()).toEqual([
      'output:1=ran\n',
      expect.stringMatching(/^state:1$/),
      'exit:1=0',
      'gone:1',
    ]);
    const cut = new Wire();
    wires.push(cut);
    cut.write(bytes);
    cut.write(state.subarray(0, state.byteLength - 1));
    (cut.child.stdin as Writable).end();
    await cut.left(1);
    expect({ trace: cut.trace(), exit: cut.exit }).toEqual({
      trace: [],
      exit: { code: null, signal: 'SIGKILL' },
    });
  });
});

describe('the allowance counts a call as it joins (ADR-0563 §5)', () => {
  it('a call that starts and ends between two watchdog samples still raised it', async () => {
    const wire = osWorker();
    wire.run(1, WAITS, 16);
    await wire.until(KIND.output, 1);
    await wire.sample();
    // Call 2 joins and leaves with no sample in between.
    wire.run(2, 'console.log(2)', 1024);
    await wire.left(2);
    // What call 2 left resident, as the OS shows it: the read is over call 1's own ceiling
    // (256 + 3 × 16 MiB), ≥ 2 × it, under the allowance with call 2 (256 + 3 × 1040 MiB), ≤ ½ of it.
    await wire.supply(1024);
    const read = (await wire.sample()) ?? 0;
    expect(read).toBeGreaterThan(rssCeilingBytes([16]));
    expect(2 * read).toBeLessThan(rssCeilingBytes([16, 1024]));
    cancel(wire, 1);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=a\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);

  it('on the real reading: call 1 holding 700 MiB, call 2 joined and left before the sample', async () => {
    const wire = osWorker();
    // Call 1 at 16 MiB holds 700 MiB of wasm pages, really touched, live while it runs; no sample yet.
    // Premises, both in the trace: wasm pages count in no isolate's memoryLimit (else call 1 ends
    // `memory`, not by its cancel), and the ceiling is the worker's, B + 3 × A (README §API): past
    // its own 3 × 16, call 1 is judged with the A call 2 raised, not alone.
    wire.run(1, grows(70), 16);
    await wire.until(KIND.output, 1);
    wire.run(2, 'console.log(2)', 1024);
    await wire.left(2);
    // The watchdog's read, those pages held (≈ 780 MiB): over call 1's own ceiling (256 + 3 × 16 MiB),
    // ≥ 2 × it, under the allowance with call 2 (256 + 3 × 1040 MiB), ≤ ½ of it.
    const read = (await wire.sample()) ?? 0;
    expect(read).toBeGreaterThan(rssCeilingBytes([16]));
    expect(2 * read).toBeLessThan(rssCeilingBytes([16, 1024]));
    cancel(wire, 1);
    await wire.left(1);
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=grew\n', 'output:2=2\n', 'exit:2=0', 'gone:2', 'exit:1=1', 'gone:1'],
      exit: undefined,
    });
  }, 60_000);
});

describe('through the pool: a call already on its way to a worker that goes idle (ADR-0563 §5)', () => {
  it('runs there once, not rerun; the worker retired: the next call goes elsewhere, it ends', async () => {
    // The first worker spawns through a wrapper of this Node: its watchdog samples on SIGUSR2 only
    // (never sent here), every RSS read 512 MiB over the real one (`fixtures/late-free`, from its
    // start): idle after call 1, it reads itself over 256 MiB and retires. The pool places call 2
    // next to call 1; its request is held in this consumer's socket, as a large request still in
    // the pipe would be, until the pool has read the retire. Each worker channel's frames, in order.
    const { value } = await consumer(`
      const { chmodSync, mkdtempSync, writeFileSync } = await import('node:fs');
      const { tmpdir } = await import('node:os');
      const node = process.execPath;
      const wrapper = mkdtempSync(tmpdir() + '/through-the-pool-') + '/node';
      writeFileSync(wrapper, '#!/bin/sh\\nexec "' + node + '" --import "' + ${JSON.stringify(MANUAL_CLOCK)} + '" --import "' + ${JSON.stringify(LATE_FREE_FROM_START)} + '" "$@"\\n');
      chmodSync(wrapper, 0o755);
      const holds = (head) => head.startsWith('{"type":"run"') && head.includes('"call":2,');
      ${SEEN}
      process.execPath = wrapper;
      const first = settle(runCode("console.log('first')"));
      const second = settle(runCode("console.log('second')"));
      process.execPath = node;
      Socket.prototype.write = write;
      const [worker] = children();
      const firstResult = await first;
      await until(() => (frames().includes('retire:0') ? true : undefined));
      const third = await runCode("console.log('third')");
      const thirdElsewhere = children().some((p) => p !== worker);
      const wasHeld = held !== undefined;
      held();
      const secondResult = await second;
      await until(() => (children().includes(worker) ? undefined : true));
      out({ wasHeld, firstResult, third, thirdElsewhere, secondResult, frames: frames(), reruns: poolReruns() });`);
    expect(value).toEqual({
      wasHeld: true,
      firstResult: { stdout: 'first\n', stderr: '', exitCode: 0 },
      third: { stdout: 'third\n', stderr: '', exitCode: 0 },
      thirdElsewhere: true,
      secondResult: { stdout: 'second\n', stderr: '', exitCode: 0 },
      // Call 2 runs where it was placed, after the retire: the worker then ends (awaited above).
      frames: ['output:1', 'exit:1', 'gone:1', 'retire:0', 'output:2', 'exit:2', 'gone:2'],
      reruns: 0,
    });
  }, 90_000);

  it('on the real reading: a state arriving at the idle worker retires it; that call runs there, the next goes elsewhere, it ends', async () => {
    // Call 2, a sandbox run, is placed on the warm idle worker: its state (512 MiB) reaches it, its
    // line held in this consumer's socket. The worker holds the bytes read, idle: its real RSS rises
    // past 256 MiB and stays there (≥ 2 × it once all arrived), so it retires (over by a request
    // alone: retired first, ADR-0563 Corrections 2026-12-03). Its isolate at 2048 MiB: restoring and
    // capturing the state needs about 1 GiB (refused at 960, 2026-12-06).
    const { value } = await consumer(
      `
      const sb = await createSandbox({ maxFsBytes: 1100 << 20, maxFileBytes: 512 << 20 });
      await sb.writeFile('a.js', "console.log('s')");
      await sb.writeFile('big', Buffer.alloc(512 << 20, 7));
      const holds = (head) => head.startsWith('{"type":"run"') && head.includes('"call":2,');
      ${SEEN}
      const warm = await runCode("console.log('warm')");
      const [worker] = children();
      const exec = settle(sb.exec('a.js', { memoryLimitMb: 2048, timeoutMs: 60000 }));
      await until(() => (frames().includes('retire:0') ? true : undefined));
      const next = await runCode("console.log('next')");
      const wasHeld = held !== undefined;
      held();
      const execResult = await exec;
      await until(() => (children().includes(worker) ? undefined : true));
      out({ warm, wasHeld, next, execResult, frames: frames(), reruns: poolReruns() });`,
      { timeoutMs: 110_000 },
    );
    expect(value).toEqual({
      warm: { stdout: 'warm\n', stderr: '', exitCode: 0 },
      wasHeld: true,
      next: { stdout: 'next\n', stderr: '', exitCode: 0 },
      execResult: { stdout: 's\n', stderr: '', exitCode: 0 },
      // Call 3 ran elsewhere: none of its frames here.
      frames: [
        'output:1',
        'exit:1',
        'gone:1',
        'retire:0',
        'output:2',
        'state:2',
        'exit:2',
        'gone:2',
      ],
      reruns: 0,
    });
  }, 120_000);
});

describe('a retired worker’s bound, 256 MiB + 3 × (A + R) (README §API, ADR-0563 §5)', () => {
  it('at that value: a call on its way runs under it; over it, the worker is lost', async () => {
    const wire = osWorker();
    // Call 1 (A = 64) ends with the worker reading 1 GiB over the OS's: it retires, and what it left
    // counts up to call 1's ceiling only (256 + 3 × 64 MiB).
    await wire.supply(1024);
    wire.run(1, 'console.log(1)', 64);
    await wire.until(KIND.retire, 0);
    // Taken with that read (the retire's): from here the OS's own.
    await wire.supply(0);
    // Call 2 (R = 16), on its way: it runs there, and waits.
    wire.run(2, WAITS, 16);
    await wire.until(KIND.output, 2);
    // The README's number, not the product's function: a changed formula moves only the worker.
    const bound = (256 + 3 * (64 + 16)) * MiB;
    // The OS's read while call 2 runs, then two watchdog reads: 16 MiB under the bound, 16 MiB over.
    const os = ((await wire.sample()) ?? 0) / MiB;
    await wire.supply(bound / MiB - os - 16);
    const under = await wire.sample();
    await wire.supply(bound / MiB - os + 16);
    const over = await wire.sample();
    await wire.left(2);
    expect(under).toBeLessThan(bound);
    expect(over).toBeGreaterThan(bound);
    // A shared worker blames nobody: no terminal frame for call 2, the worker killed itself.
    expect({ trace: wire.trace(), exit: wire.exit }).toEqual({
      trace: ['output:1=1\n', 'exit:1=0', 'gone:1', 'output:2=a\n'],
      exit: { code: null, signal: 'SIGKILL' },
    });
  }, 60_000);

  it('on the real reading: call 1 left far more than its ceiling; the call on its way is lost at the bound', async () => {
    const wire = osWorker();
    // The consumer stops reading frames: call 1 (A = 16) prints 1 GiB, 1 MiB a turn, all of it
    // queued in the worker as it ends — no sample before (its window). Idle over 256 MiB, it
    // retires; what it left counts up to call 1's ceiling only (256 + 3 × 16 MiB).
    const held = 1024;
    wire.holdFrames();
    wire.write(
      `${JSON.stringify({ type: 'run', call: 1, code: `const s = new Uint8Array(${MiB}).fill(120); let i = 0; const step = () => { if (i++ < ${held}) { process.stdout.write(s); setImmediate(step) } }; step()`, memoryLimitMb: 16, maxOutputBytes: (held + 1) * MiB })}\n`,
    );
    await wire.read(1);
    // Call 2 (R = 32) on its way, then call 3's line, all but its end, past any socket buffer: once
    // the worker holds all of it but what the pipe holds, call 2 was read whole and joined.
    wire.run(2, WAITS, 32);
    wire.write('{"type":"run","call":3,"code":"console.log(3)//');
    writeMiB(wire, 16);
    await wire.flushed();
    // The watchdog's read while call 2 runs, those bytes still queued (≥ 1 GiB): over the bound, ≥ 2 × it.
    const bound = (256 + 3 * (16 + 32)) * MiB;
    const read = (await wire.sample()) ?? 0;
    await wire.left(2);
    expect(read).toBeGreaterThan(bound);
    // Its frames never read, the worker killed itself.
    expect(wire.exit).toEqual({ code: null, signal: 'SIGKILL' });
  }, 60_000);
});

describe('a call with large args over a state (ADR-0563 §5)', () => {
  it('its request, parsed and whole only with its state, does not lose its neighbour’s worker', async () => {
    const { value } = await consumer(
      `
      const sb = await createSandbox({ maxFsBytes: 256 << 20 });
      await sb.writeFile('a.js', 'console.log(process.argv[2].length)');
      const big = 30 << 20;
      await sb.writeFile('big', Buffer.alloc(big, 7));
      const rounds = [];
      for (let i = 0; i < 3; i++) {
        const before = poolReruns();
        const neighbour = settle(runCode("setTimeout(() => console.log('n'), 2000)", { memoryLimitMb: 16, timeoutMs: 60000 }));
        await sleep(300);
        const exec = settle(sb.exec('a.js', { args: ['y'.repeat(120 << 20)], memoryLimitMb: 1500, timeoutMs: 60000 }));
        const [n, e] = [await neighbour, await exec];
        rounds.push({ n: n.stdout, e: e.stdout, exit: [n.exitCode, e.exitCode], reruns: poolReruns() - before });
      }
      out(rounds);`,
      { timeoutMs: 110_000 },
    );
    expect(value).toEqual(
      Array(3).fill({ n: 'n\n', e: `${120 << 20}\n`, exit: [0, 0], reruns: 0 }),
    );
  }, 120_000);
});

describe('poolReruns (ADR-0563 §6)', () => {
  it('counts each call rerun after its worker was lost, none otherwise', async () => {
    const { value } = await consumer(`
      const before = poolReruns();
      const plain = await runCode('console.log(1)');
      const quiet = poolReruns();
      const calls = [0, 1].map((i) => settle(runCode("setTimeout(() => console.log('y" + i + "'), 3000)", { timeoutMs: 20000 })));
      const worker = await waitFor(() => children()[0], 5000);
      await sleep(500);
      kill(worker);
      const results = await Promise.all(calls);
      out({ before, plain, quiet, results, after: poolReruns() });`);
    expect(value).toEqual({
      before: 0,
      plain: { stdout: '1\n', stderr: '', exitCode: 0 },
      quiet: 0,
      results: [0, 1].map((i) => ({ stdout: `y${i}\n`, stderr: '', exitCode: 0 })),
      after: 2,
    });
  });

  it('does not count a rerun whose worker could not start: that call ran once', async () => {
    const { value } = await consumer(`
      const call = settle(runCode("setTimeout(() => console.log('y'), 3000)", { timeoutMs: 20000 }));
      const first = await waitFor(() => children()[0], 5000);
      await sleep(500);
      process.execPath = '/nonexistent/rifty-node';
      kill(first);
      const result = await call;
      out({ code: result.code, reruns: poolReruns() });`);
    expect(value).toEqual({ code: 'ERR_ISOLATE_HOST_WORKER_LOST', reruns: 0 });
  });
});

describe('the idle retire line, 256 MiB (README §API: B > 256 MiB ⇒ retired)', () => {
  const line = 256 * MiB;
  /** Every frame, retire included, in order. */
  const order = (wire: Wire): string[] =>
    wire.frames.map(
      (f) => `${Object.entries(KIND).find(([, k]) => k === f.kind)?.[0] ?? f.kind}:${f.call}`,
    );

  it('at that value: an idle read of exactly 256 MiB keeps the worker, one page over retires it', async () => {
    const wire = osWorker();
    // Call 1 runs and leaves; idle, one read of exactly the README's line (supplied: the OS's own
    // drifts by pages between two reads).
    wire.run(1, 'console.log(1)', 16);
    await wire.left(1);
    await wire.supplyExact(line);
    const at = await wire.sample();
    // Back to the OS's own: call 2 runs and leaves. Its frames come after any retire that read sent.
    await wire.supply(0);
    wire.run(2, 'console.log(2)', 16);
    await wire.left(2);
    // Idle again: one read a page over the line. A call on its way to a retired worker runs there.
    await wire.supplyExact(line + 4096);
    const over = await wire.sample();
    await wire.supply(0);
    wire.run(3, 'console.log(3)', 16);
    await wire.left(3);
    expect({ at, over, order: order(wire) }).toEqual({
      at: line,
      over: line + 4096,
      order: [
        'output:1',
        'exit:1',
        'gone:1',
        'output:2',
        'exit:2',
        'gone:2',
        'retire:0',
        'output:3',
        'exit:3',
        'gone:3',
      ],
    });
  }, 60_000);

  // On the real reading: call 1 runs and leaves; idle, the worker holds a request still arriving
  // (JSON whitespace, held as read), which raises its read to `mib` MiB; one watchdog read, then
  // the request's end: call 2's output comes after any retire that read sent. What follows it is
  // not the read's: parsing that line leaves garbage, so call 2's end may retire (settle path).
  // 192 and 384 MiB: between the line and half or twice it, so a line moved to either reds a row
  // (`pool-faults` reads ~620 MiB, past both). Not reached on a real read: a line moved within
  // ~70 MiB of 256, and `>` → `>=` — the exact row above only.
  const idleAt = async (mib: number): Promise<{ read: number | undefined; order: string[] }> => {
    const wire = osWorker();
    wire.run(1, 'console.log(1)', 16);
    await wire.left(1);
    const os = ((await wire.sample()) ?? 0) / MiB;
    wire.write('{"type":"run",');
    writeMiB(wire, Math.max(0, Math.round(mib - os)), ' ');
    await wire.flushed();
    const read = await wire.sample();
    wire.write(`"call":2,"code":"console.log(2)","memoryLimitMb":16,"maxOutputBytes":${MiB}}\n`);
    await wire.left(2);
    return { read, order: order(wire) };
  };

  it('on the real reading: idle under it, the worker stays for the call on its way', async () => {
    const { read, order } = await idleAt(192);
    expect(read).toBeLessThan(line);
    expect(order.slice(0, order.indexOf('output:2') + 1)).toEqual([
      'output:1',
      'exit:1',
      'gone:1',
      'output:2',
    ]);
  }, 60_000);

  it('on the real reading: idle over it, the worker retires', async () => {
    const { read, order } = await idleAt(384);
    expect(read).toBeGreaterThan(line);
    expect(order).toEqual([
      'output:1',
      'exit:1',
      'gone:1',
      'retire:0',
      'output:2',
      'exit:2',
      'gone:2',
    ]);
  }, 60_000);
});
