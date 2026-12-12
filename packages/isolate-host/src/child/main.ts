/**
 * Worker process (pool ADR, ADR-0557 §6): a long-lived embedder of many rifty
 * guests, one fresh isolated-vm isolate per call (`@riftydev/isolate-guest`,
 * ADR-0558). Spawned with `--no-node-snapshot` and an empty env by the
 * consumer's pool; requests arrive on stdin (`RequestReader`), results leave as
 * call-addressed frames on fd 3. Only copying `ivm.Callback`s over the
 * export's validated host functions cross into an isolate.
 *
 * Kills itself (SIGKILL) when its stdin ends (consumer gone), when an isolate
 * reports a catastrophic error (V8: unrecoverable), or when its RSS passes the
 * ceiling of its live calls; the consumer reruns what was in flight.
 */
import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import {
  IMPORT_GAP,
  MAX_HOST_CALLS,
  MAX_HOST_VALUE_BYTES,
  NATURAL_EXIT,
  NEEDS_EVAL_TS,
  UNCOPYABLE_REJECTION,
  createHostBridge,
  decodeHostValue,
  exitStatus,
} from '@riftydev/isolate-guest';
import ivm from 'isolated-vm';
import {
  FRAME_CHANNEL_FD,
  KIND,
  MAX_ERROR_TEXT,
  RECYCLE_RSS_BYTES,
  RequestReader,
  type ResultRequest,
  type RunRequest,
  STUCK_GRACE_MS,
  frame,
  rssCeilingBytes,
} from '../protocol.ts';
import { OutputBudget, importGapError } from './bridge.ts';
import { EvalTsMemoryError, classifyEvalTsOffThread } from './eval-ts.ts';
import { type StoredTemplate, resumeTemplateWarm, templateHostCallbacks } from './host-template.ts';
import { SnapshotPool } from './snapshots.ts';

// A young GC V8 posts as a task runs before isolated-vm reads its weak rejection records, taking a
// promise nobody holds (`backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`). One an
// allocation triggers still may; not a spawn argument, which a Node without the flag would die on.
setFlagsFromString('--no-minor-gc-task');
// Wasm code GC posts a task to every isolate of the process from a background thread, holding the
// WasmEngine's lock; isolated-vm 7.0.2's task runner may make that thread the last owner of a
// disposed isolate, whose teardown takes the same lock: the worker deadlocks
// (`backlog/distribution/isolate-host-worker-deadlock-isolate-teardown`). Every guest compiles wasm.
setFlagsFromString('--no-wasm-code-gc');

const channel = new Socket({ fd: FRAME_CHANNEL_FD, readable: false, writable: true });
const die = (): never => process.kill(process.pid, 'SIGKILL') as never;
channel.on('error', die);
const send = (kind: number, call: number, payload: Uint8Array): void => {
  channel.write(frame(kind, call, payload));
};
/** Flush what is queued, then die (a fallback in case the channel never drains). */
const dieAfterFlush = (): void => {
  channel.write(new Uint8Array(0), die);
  setTimeout(die, 200).unref();
};

const guestSource = readFileSync(new URL('./guest.js', import.meta.url), 'utf8');
/** Worker-side V8 startup snapshot cache + at most one fresh standby isolate. */
const snapshots = new SnapshotPool(guestSource, dieAfterFlush);
/** Single-roundtrip guest boot: bind host bridge, remove `__riftyGuest`, return one dispatcher. */
const DISPATCH_BOOT = `
  const g = globalThis.__riftyGuest;
  delete globalThis.__riftyGuest;
  if (typeof g.init === 'function') {
    g.init({
      timeOrigin: $0.timeOrigin,
      allowSharedArrayBuffer: $0.allowSharedArrayBuffer,
      functions: Object.freeze($0.functions),
      write: $1,
      timerStart: $2,
      timerClear: $3,
      now: $4,
      random: $5,
      exhausted: $6,
      call: $7,
    }, true);
  }
  const { run, runWithEvalTs, runFile, status, fire, rejection, settle, snapshot, restore, restoreHostLayered } = g;
  return (op, a, b, c, d, e, f, g1, h, i, j) => {
    if (op === 0) return run(a);
    if (op === 1) return runFile(a, b);
    if (op === 2) return status();
    if (op === 3) return fire(a);
    if (op === 4) return rejection(a);
    if (op === 5) return settle(a, b, c);
    if (op === 6) return snapshot(a);
    if (op === 7) return restore(a, b);
    if (op === 9) return runWithEvalTs(a, b, c, d);
    return restoreHostLayered(
      { longest: a, slack: b, meta: c, dir: d, read: e, readRange: f, weight: g1, cjs: h },
      i,
      j,
    );
  };
`;
/** Keep standby warm only when idle RSS sits comfortably below the recycle line. */
const STANDBY_HEADROOM_BYTES = 96 * 1024 * 1024;

interface Live {
  readonly limitMb: number;
  /** The only call of a solo worker (a rerun): its worker's exhaustion is its own. */
  readonly solo: boolean;
  readonly isolate: ivm.Isolate;
  /** Optional ephemeral off-thread isolate (e.g. eval-ts classifier), disposed on cancel. */
  auxIsolate?: ivm.Isolate;
  /** Optional queued cancellation hook (e.g. waiting for the single eval-ts classifier slot). */
  cancelWait?: () => void;
  /** This worker disposed the isolate (cancel, end of call); anything else was its heap limit. */
  disposedHere: boolean;
  reported: boolean;
  cancelled: boolean;
  unwound: boolean;
  /**
   * A sandbox run's restore (0) or capture (1) is in the isolate: its end
   * there is that refused state (`REFUSED`), not `memory`.
   */
  stateWork: 0 | 1 | undefined;
  /**
   * A sandbox run before its guest code: this worker holds its state (the
   * request and its bytes), so an exhaustion of the process is the
   * state's — a refused restore. Its isolate's own heap limit in the bundle's
   * boot stays `memory`, as for `runCode`.
   */
  holdsState: boolean;
  report(kind: number, payload: Uint8Array): void;
  /** The run's exit status once it ended (a capture refused after it keeps it). */
  status: number;
  /** End a sandbox run whose state was not restored or captured. */
  refuse(reason: number): void;
  /** A sandbox run's state fate (a `state` or `refused` frame) went out. */
  stateSent: boolean;
  /** The consumer settled one of its host calls (ADR-0591 §7). */
  result(request: ResultRequest, bytes: Uint8Array | undefined): void;
}
const live = new Map<number, Live>();
/** Largest sum of live calls' `memoryLimitMb` since the worker was last idle. */
let busyAllowanceMb = 0;
/** What finished calls left when the worker last went busy, at least 256 MiB: its ceiling's base. */
let busyBaseBytes = RECYCLE_RSS_BYTES;
/** Templates by key (ADR-0572 §1): their packs, outside every isolate, parsed lazily on first run. */
const templates = new Map<string, StoredTemplate>();
/** Their bytes: held by design, no call's and no leftover. */
let heldBytes = 0;
/** The worker's RSS beyond the templates it holds: what the watermark and the ceiling judge. */
const ownRss = (): number => process.memoryUsage.rss() - heldBytes;
/** The ceiling the finished calls ran under when the worker last went idle. */
let idleCeilingBytes = Number.POSITIVE_INFINITY;
/** What finished calls left, sampled while idle: never a request still arriving, never over their ceiling. */
let leftBytes = 0;
/**
 * A guess, not a measured bound: how long a read over 256 MiB taken right after the worker's last
 * isolate ended (disposed here, or by its heap limit) is re-read before it retires the worker. isolated-vm (7.0.2) gives no signal that a
 * disposed isolate is freed: the pool thread that ran its last task frees it when it lets go, after
 * `dispose()` returns. Seen on CI (linux-x64, one run, PR #524): the read in between 96–119 MiB over
 * the run before, settled 66–75 MiB lower 2.9–5.8 ms later. A free later than this retires as before.
 */
const RELEASE_WAIT_MS = 100;
/** A read after the last isolate ended was over the line: until it settles, the idle sample does not judge. */
let settling = false;
/**
 * Re-read until under the line or the wait is out, then judge as `report` would have. No request is
 * read meanwhile (no isolate is made: only the free lowers the read); the run's frames are already out.
 */
const settle = (): void => {
  settling = true;
  stdin.pause();
  const end = performance.now() + RELEASE_WAIT_MS;
  const check = (): void => {
    const rss = ownRss() - pendingBytes();
    if (rss > RECYCLE_RSS_BYTES && performance.now() < end) {
      setTimeout(check, 1);
      return;
    }
    settling = false;
    stdin.resume();
    if (rss > RECYCLE_RSS_BYTES) retire();
    else resumeTemplateWarm();
    if (live.size === 0) sampleLeft();
  };
  setTimeout(check, 1);
};
/** One RSS read (templates left out): what finished calls left, and the retirement above 256 MiB (B > 256 MiB ⇒ retired). */
const sampleLeft = (): number | undefined => {
  if (settling) return undefined;
  const rss = ownRss();
  leftBytes = Math.min(rss - pendingBytes(), idleCeilingBytes);
  if (rss > RECYCLE_RSS_BYTES) retire();
  return rss;
};
/** `id` leaves `live`; the last one out samples what the finished calls left. */
const leave = (id: number): void => {
  live.delete(id);
  if (live.size > 0) return;
  idleCeilingBytes = rssCeilingBytes([busyAllowanceMb], busyBaseBytes);
  sampleLeft();
  // Again once its isolate is disposed (that immediate was queued first): what stays.
  setImmediate(() => {
    if (live.size !== 0) return;
    const rss = sampleLeft();
    if (
      rss !== undefined &&
      !retiring &&
      !settling &&
      pendingBytes() === 0 &&
      rss < RECYCLE_RSS_BYTES - STANDBY_HEADROOM_BYTES
    ) {
      snapshots.warmStandby();
    }
  });
};
let retiring = false;
const retire = (): void => {
  if (retiring) return;
  retiring = true;
  snapshots.disposeStandby();
  send(KIND.retire, 0, new Uint8Array(0));
};

setInterval(() => {
  // Its own heap limit disposed this isolate: a certain culprit, even while a
  // builtin keeps its thread (step 0: the run may not settle for seconds).
  for (const call of live.values()) {
    if (call.isolate.isDisposed && !call.disposedHere && call.stateWork === undefined)
      call.report(KIND.memory, new Uint8Array(0));
  }
  // Idle above the watermark: retire, never die under a call the consumer may be placing.
  if (live.size === 0) {
    sampleLeft();
    return;
  }
  const rss = ownRss() - pendingBytes();
  // The allowance never shrinks while the worker is busy: memory a finished call
  // left resident is not a later call's (ADR-0563 §5).
  let liveMb = 0;
  for (const call of live.values()) liveMb += call.limitMb;
  busyAllowanceMb = Math.max(busyAllowanceMb, liveMb);
  if (rss > rssCeilingBytes([busyAllowanceMb], busyBaseBytes)) {
    // A solo worker's only call: the crossing is its own (ADR-0563 §6). Anywhere
    // else nobody is blamed: the consumer reruns each call alone.
    for (const call of live.values()) {
      if (!call.solo) continue;
      if (call.stateWork !== undefined) call.refuse(call.stateWork);
      else if (call.holdsState) call.refuse(0);
      else call.report(KIND.memory, new Uint8Array(0));
    }
    dieAfterFlush();
  }
}, 25);

/** `stateBytes`: a sandbox run's state. */
async function run(request: RunRequest, stateBytes: Uint8Array | undefined): Promise<void> {
  const id = request.call;
  // Before the guest's entry exists, a failure is this worker's, not the guest's.
  let started = false;
  const output = new OutputBudget(request.maxOutputBytes);
  let flushScheduled = false;
  let sentTruncated = false;
  let closeBridge = (): void => {};
  const flush = (): void => {
    flushScheduled = false;
    if (state.reported) return;
    const chunks = output.drain();
    // The consumer accepts only new bytes or the one truncation flip (protocol state).
    if (chunks.length === 0 && (!output.truncated || sentTruncated)) return;
    const t = output.truncated ? 1 : 0;
    // A truncation flip with nothing new to send is its own frame.
    if (chunks.length === 0) send(KIND.output, id, Uint8Array.of(1, t));
    for (const [fd, bytes] of chunks) {
      const payload = new Uint8Array(2 + bytes.byteLength);
      payload[0] = fd;
      payload[1] = t;
      payload.set(bytes, 2);
      send(KIND.output, id, payload);
    }
    sentTruncated = output.truncated;
  };

  let dispatch: ivm.Reference<(...args: unknown[]) => unknown> | undefined;
  // Host calls (ADR-0591): the run's function names, its calls in flight (id → bytes).
  const functions = request.functions ?? [];
  const hostCalls = new Map<number, number>();
  let hostBytes = 0;
  let nextHostCall = 1;
  const stateHolder: { current?: Live } = {};
  const allowSab = request.allowSharedArrayBuffer !== false;
  let isolate: ivm.Isolate;
  let contextPromise: Promise<ivm.Context>;
  try {
    ({ isolate, context: contextPromise } = snapshots.acquire(request.memoryLimitMb, {
      // V8 cannot recover this process: report the culprit, then the consumer reruns the rest.
      onCatastrophicError: () => {
        // A sandbox run's restore or capture that kills V8 is its refused state (ADR-0568 §3).
        const liveState = stateHolder.current;
        if (liveState === undefined) send(KIND.memory, id, new Uint8Array(0));
        else if (liveState.stateWork === undefined)
          liveState.report(KIND.memory, new Uint8Array(0));
        else liveState.refuse(liveState.stateWork);
        dieAfterFlush();
      },
      // `import()` is a gap this host cannot serve, and a rejection the guest may
      // never observe (it can drain first, or swallow it): the run ends here,
      // loudly; the guest's promise rejects too, with no worker frame in its stack.
      importModuleDynamically: () => {
        output.write(2, new TextEncoder().encode(`Error: ${IMPORT_GAP}\n`));
        stateHolder.current?.report(KIND.exit, Uint8Array.of(1));
        throw importGapError();
      },
      onUnhandledRejection: (reason: unknown) => {
        try {
          dispatch?.applyIgnored(undefined, [4, reason], { arguments: { copy: true } });
        } catch {
          try {
            dispatch?.applyIgnored(undefined, [4, UNCOPYABLE_REJECTION]);
          } catch {
            // The isolate is gone: its call already has its terminal frame.
          }
        }
      },
    }));
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    channel.write(
      Buffer.concat([
        frame(KIND.error, id, new TextEncoder().encode(text).subarray(0, MAX_ERROR_TEXT)),
        frame(KIND.gone, id, new Uint8Array(0)),
      ]),
    );
    return;
  }
  /** The isolate is gone for good: disposed and its run unwound. */
  /**
   * The one "left the worker" event, for every end (exit, timeout, memory, cancel,
   * refused state): once the call has its terminal frame AND its isolate has
   * stopped, a `gone` frame tells the consumer its slot is free (ADR-0563 §7, ADR-0568 §5).
   */
  let goneSent = false;
  const gone = (): void => {
    if (goneSent || !state.reported || !state.unwound) return;
    goneSent = true;
    send(KIND.gone, id, new Uint8Array(0));
  };
  const forget = (): void => {
    state.unwound = true;
    gone();
    if (!live.has(id)) return;
    if (state.reported) leave(id);
  };
  const state: Live = {
    limitMb: request.memoryLimitMb,
    solo: request.solo === true,
    isolate,
    disposedHere: false,
    reported: false,
    cancelled: false,
    unwound: false,
    stateWork: undefined,
    holdsState: request.sandbox !== undefined,
    status: 1,
    stateSent: false,
    result(request, bytes) {
      const size = hostCalls.get(request.id);
      if (size === undefined || state.reported) return;
      hostCalls.delete(request.id);
      hostBytes -= size;
      const value = request.ok ? decodeHostValue(bytes as Uint8Array) : request.error;
      // Its own host task into the isolate (ADR-0591 §8); the isolate may be gone meanwhile.
      dispatch
        ?.apply(undefined, [5, request.id, request.ok, value], { arguments: { copy: true } })
        .catch(() => {});
    },
    refuse(reason) {
      if (state.reported) return;
      flush();
      if (!state.stateSent) send(KIND.refused, id, Uint8Array.of(reason));
      state.stateSent = true;
      state.report(KIND.exit, Uint8Array.of(state.status));
    },
    /** The call's one terminal frame; the isolate ends with it. */
    report(kind, payload) {
      if (state.reported) return;
      flush();
      // One rule for every way a sandbox run ends here (the import() gap, a broken guest
      // tail, …): an `exit` carries its state's fate; without a capture, the state of before.
      if (kind === KIND.exit && request.sandbox && !state.stateSent && !state.cancelled) {
        send(KIND.refused, id, Uint8Array.of(1));
        state.stateSent = true;
      }
      state.reported = true;
      closeBridge();
      // Retire first (call 0, order-free): no call is placed here once this slot frees, however the
      // bytes are split — except on the settle path below, where `retire` may follow `gone`.
      // A run that unwound is in no isolate callback: its isolate goes now, so the judgement
      // below (and `leave`) reads what stays, not what is about to go (a template's copy).
      if (state.unwound && !isolate.isDisposed) {
        state.disposedHere = true;
        isolate.dispose();
      }
      const idle = [...live.values()].every((c) => c === state || c.reported);
      const rss = state.unwound && idle ? ownRss() : 0;
      // Over the line beside a request still arriving: maybe the isolate just ended (run or heap
      // limit) is not freed yet. Judged once it settles, after this run's frames: it pays nothing; a
      // call placed meanwhile waits up to the bound, then runs here (ADR-0563 Corrections
      // 2026-12-03). Over only by that request: retired first, as ever.
      const unsettled = !retiring && !settling && rss - pendingBytes() > RECYCLE_RSS_BYTES;
      if (!unsettled && rss > RECYCLE_RSS_BYTES) retire();
      if (state.unwound) {
        // Already stopped: the terminal frame and `gone` in one write, so the consumer reads
        // the slot free with the result (a separate `gone` chunk made it spawn a worker).
        goneSent = true;
        channel.write(
          Buffer.concat([frame(kind, id, payload), frame(KIND.gone, id, new Uint8Array(0))]),
        );
      } else send(kind, id, payload);
      if (!isolate.isDisposed) {
        state.disposedHere = true;
        // Not inside an isolate callback (`importModuleDynamically` reports from one).
        setImmediate(() => isolate.isDisposed || isolate.dispose());
      }
      if (unsettled) settle();
      if (state.unwound) leave(id);
      else {
        // Still running after dispose (a builtin that ignores termination): this
        // worker takes no new call (I4).
        setTimeout(() => state.unwound || retire(), STUCK_GRACE_MS).unref();
      }
    },
  };
  stateHolder.current = state;
  // Idle → busy: the allowance starts from this call, the ceiling from what finished calls left
  // (sampled idle, before this request was whole) — not this one's to pay, while its own request
  // is (it may have been on the way while they ran: the consumer placed it on a busy worker).
  if (live.size === 0) {
    busyAllowanceMb = 0;
    busyBaseBytes = Math.max(RECYCLE_RSS_BYTES, leftBytes);
  }
  live.set(id, state);
  // Counted as it joins, not at the next sample: a call that ends between two still raised it.
  let liveMb = 0;
  for (const call of live.values()) liveMb += call.limitMb;
  busyAllowanceMb = Math.max(busyAllowanceMb, liveMb);
  try {
    const context = await contextPromise;
    const bridge = createHostBridge({
      write: (fd, bytes) => {
        // The run's output is fixed when its status is out: what the guest's realm prints
        // while its state is captured (its own replaced intrinsics) is not the run's.
        if (state.stateWork === 1) return;
        if (!output.write(fd, bytes) || flushScheduled) return;
        flushScheduled = true;
        // Batch: guest writes arrive as separate host tasks; one frame batch per 5 ms.
        setTimeout(flush, 5);
      },
      // Settles once the guest ran the callback: an interval re-arms only then (ADR-0558).
      fire: (timer) => dispatch?.apply(undefined, [3, timer]),
      // Its own memory outside the heap (ADR-0590): a certain culprit, as its heap limit is.
      exhausted: () => {
        if (state.stateWork === undefined) state.report(KIND.memory, new Uint8Array(0));
        else state.refuse(state.stateWork);
      },
      // The guest bundle checked all this; checked again: an escaped guest is not trusted here.
      call: (index, bytes) => {
        if (state.reported || state.cancelled || state.stateWork !== undefined) return 0;
        if (index >= functions.length) throw new Error('no such host function');
        if (hostCalls.size >= MAX_HOST_CALLS || hostBytes + bytes.byteLength > MAX_HOST_VALUE_BYTES)
          throw new Error('host call past a limit');
        decodeHostValue(bytes, false);
        const callId = nextHostCall++;
        hostCalls.set(callId, bytes.byteLength);
        hostBytes += bytes.byteLength;
        // What the guest wrote before the call reaches the consumer first.
        flush();
        const payload = new Uint8Array(8 + bytes.byteLength);
        const view = new DataView(payload.buffer);
        view.setUint32(0, callId);
        view.setUint32(4, index);
        payload.set(bytes, 8);
        send(KIND.call, id, payload);
        return callId;
      },
    });
    closeBridge = bridge.close;
    if (state.reported) closeBridge();
    const bootConfig = new ivm.ExternalCopy({
      timeOrigin: bridge.timeOrigin,
      allowSharedArrayBuffer: allowSab,
      functions,
    }).copyInto({ release: true });
    dispatch = (await context.evalClosure(
      DISPATCH_BOOT,
      [
        bootConfig,
        new ivm.Callback(bridge.functions.write),
        new ivm.Callback(bridge.functions.timerStart),
        new ivm.Callback(bridge.functions.timerClear),
        new ivm.Callback(bridge.functions.now),
        new ivm.Callback(bridge.functions.random),
        new ivm.Callback(bridge.functions.exhausted),
        new ivm.Callback(bridge.functions.call),
      ],
      { result: { reference: true } },
    )) as ivm.Reference<(...args: unknown[]) => unknown>;
    const sandbox = request.sandbox;
    const snapshotOptions = { template: null, maxBytes: sandbox?.maxFsBytes ?? 0 };
    if (sandbox) {
      const layer = sandbox.template === undefined ? undefined : templates.get(sandbox.template);
      if (sandbox.template !== undefined && layer === undefined)
        throw new Error(`no template ${sandbox.template} on this worker`);
      // Decoding and copying the state into the isolate is the restore.
      state.stateWork = 0;
      try {
        // An exact buffer of the state (`RequestReader`).
        if (layer === undefined) {
          await dispatch.apply(undefined, [7, stateBytes, snapshotOptions], {
            arguments: { copy: true },
          });
        } else {
          // Host-backed lazy template: files load on demand without copying the pack into the isolate.
          const hostTpl = await templateHostCallbacks(layer, sandbox.maxFsBytes, () =>
            retiring ? 'stop' : settling ? 'pause' : 'run',
          );
          await dispatch.apply(undefined, [
            8,
            hostTpl.longest,
            hostTpl.slack,
            hostTpl.callbacks.meta,
            hostTpl.callbacks.dir,
            hostTpl.callbacks.read,
            hostTpl.callbacks.readRange,
            hostTpl.callbacks.weight,
            hostTpl.callbacks.cjs,
            new ivm.ExternalCopy(stateBytes).copyInto({ release: true }),
            new ivm.ExternalCopy(snapshotOptions).copyInto({ release: true }),
          ]);
        }
      } catch {
        // Before any guest code: the bundle's own refusal, or the isolate's memory.
        if (state.cancelled) throw new Error('cancelled');
        state.unwound = true;
        state.refuse(0);
        return;
      }
      state.stateWork = undefined;
    }
    // From here a failure is the guest's run, not this worker's wiring.
    started = true;
    state.holdsState = false;
    // The status crosses as ONE PRIMITIVE and is judged HERE, in the worker's
    // realm (ADR-0557 §6): a number resolves a promise with no lookup in the
    // guest realm, so a poisoned prototype there cannot rewrite it.
    let code: unknown = await dispatch.apply(
      undefined,
      sandbox ? [1, sandbox.path, [...sandbox.args]] : [0, request.code],
      {
        arguments: { copy: true },
        result: { promise: true, copy: true },
      },
    );
    if (code === NEEDS_EVAL_TS && !sandbox && !state.cancelled) {
      let verdict: Awaited<ReturnType<typeof classifyEvalTsOffThread>>;
      try {
        verdict = await classifyEvalTsOffThread(request.code, {
          isCancelled: () => state.cancelled,
          onCancel: (fn) => {
            state.cancelWait = fn;
          },
          onIsolate: (aux) => {
            state.auxIsolate = aux;
            if (aux !== undefined && state.cancelled && !aux.isDisposed) aux.dispose();
          },
          onWorkerFatal: dieAfterFlush,
        });
      } catch (error) {
        if (error instanceof EvalTsMemoryError) {
          state.unwound = true;
          state.report(KIND.memory, new Uint8Array(0));
          return;
        }
        // Infrastructure failure before any guest code ran: report `KIND.error`, not exit 1.
        started = false;
        throw error;
      }
      if (state.cancelled) throw new Error('cancelled');
      code = await dispatch.apply(
        undefined,
        [9, request.code, verdict.isTs, verdict.pos, verdict.marker],
        {
          arguments: { copy: true },
          result: { promise: true, copy: true },
        },
      );
    }
    // A natural exit: Node reads the status after its 'exit' listeners' rejections ran.
    while (code === NATURAL_EXIT)
      code = await dispatch.apply(undefined, [2], { result: { copy: true } });
    state.status = exitStatus(code);
    if (sandbox && !state.reported) {
      // The end state, taken in the guest's realm: its bytes and its errors are the
      // guest's. The reason is what this worker measured, never the guest's text: bytes
      // over the cap are TOO_LARGE, anything else (a throw, not bytes) is CAPTURE
      // (ADR-0568 §3). The copy out is bounded by the isolate's memory, the frame by the cap.
      state.stateWork = 1;
      let bytes: unknown;
      try {
        // The guest's codec is asked for anything its isolate can hold: an end state over
        // the cap then comes out as bytes the trusted side measures (this worker against
        // `maxFsBytes`, the consumer's codec against the budget), not as a guest refusal.
        const captureOptions = { template: null, maxBytes: request.memoryLimitMb * 2 ** 20 };
        bytes = await dispatch.apply(undefined, [6, captureOptions], {
          arguments: { copy: true },
          result: { copy: true },
        });
      } catch {
        bytes = undefined;
      }
      if (bytes instanceof Uint8Array && bytes.byteLength <= sandbox.maxFsBytes) {
        if (!state.reported) {
          flush();
          send(KIND.state, id, bytes);
          state.stateSent = true;
        }
      } else if (!state.cancelled) state.refuse(bytes instanceof Uint8Array ? 2 : 1);
    }
    state.unwound = true;
    state.report(KIND.exit, Uint8Array.of(state.status));
  } catch (error) {
    state.unwound = true;
    // Cancelled: the consumer already settled it; this terminal frame only ends its addressing.
    if (state.cancelled) state.report(KIND.exit, Uint8Array.of(1));
    else if (isolate.isDisposed && !state.disposedHere) {
      if (state.stateWork === undefined) state.report(KIND.memory, new Uint8Array(0));
      else state.refuse(state.stateWork);
    }
    // The guest's own tail broke (its realm is the guest's to break): a failed run.
    else if (started) state.report(KIND.exit, Uint8Array.of(1));
    else {
      const text = error instanceof Error ? error.message : String(error);
      state.report(KIND.error, new TextEncoder().encode(text).subarray(0, MAX_ERROR_TEXT));
    }
  } finally {
    forget();
  }
}

function cancel(id: number): void {
  const state = live.get(id);
  if (state === undefined || state.reported) return;
  state.cancelled = true;
  state.disposedHere = true;
  // Its heap limit may have disposed it already (inside the 25 ms poll window).
  state.cancelWait?.();
  if (!state.isolate.isDisposed) state.isolate.dispose();
  if (state.auxIsolate !== undefined && !state.auxIsolate.isDisposed) state.auxIsolate.dispose();
  // The run unwinds into `run`'s catch, which sends its terminal frame; a builtin that
  // ignores termination keeps the thread: retire after the grace.
  setTimeout(() => state.unwound || retire(), STUCK_GRACE_MS).unref();
}

// The consumer owns this worker's lifetime: stdin ends when it dies, and an
// orphan never keeps running.
const requests = new RequestReader((request, bytes) => {
  if (request.type === 'run') void run(request, bytes);
  else if (request.type === 'cancel') cancel(request.call);
  // A run that left the worker drops its results.
  else if (request.type === 'result') live.get(request.call)?.result(request, bytes);
  else if (bytes !== undefined && !templates.has(request.key)) {
    heldBytes += bytes.byteLength;
    templates.set(request.key, { pack: bytes });
  }
});
/** Bytes of a request still arriving (held as read): no call's yet, so no ceiling counts them. */
const pendingBytes = (): number => requests.pendingBytes;
// One buffer for every read: `process.stdin` makes one a chunk, and those V8 has not collected yet
// are no request's bytes (measured 25–75 MiB beside a state arriving).
const READ_BYTES = 64 * 1024;
const stdin = new Socket({
  fd: 0,
  readable: true,
  writable: false,
  onread: {
    buffer: Buffer.allocUnsafeSlow(READ_BYTES),
    callback: (n: number, buffer: Uint8Array): boolean => {
      requests.push(Buffer.from(buffer.buffer, buffer.byteOffset, n));
      return true;
    },
  },
});
stdin.on('error', die);
stdin.on('end', die);
stdin.resume();
