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

// A young GC V8 posts as a task runs before isolated-vm reads its weak rejection records, taking a
// promise nobody holds (`backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`). One an
// allocation triggers still may; not a spawn argument, which a Node without the flag would die on.
setFlagsFromString('--no-minor-gc-task');
// Wasm code GC posts a task to every isolate of the process from a background thread, holding the
// WasmEngine's lock; isolated-vm 7.0.2's task runner may make that thread the last owner of a
// disposed isolate, whose teardown takes the same lock: the worker deadlocks
// (`backlog/distribution/isolate-host-worker-deadlock-isolate-teardown`). Every guest compiles wasm.
setFlagsFromString('--no-wasm-code-gc');

/** isolated-vm's heap size (MiB) for a `memoryLimitMb`, with V8's own young generation: read once per limit. */
const heapSizes = new Map<number, number>();
const young = (semiMb: number, heapMb: number): void => {
  setFlagsFromString(`--min-semi-space-size=${semiMb}`);
  setFlagsFromString(`--max-semi-space-size=${semiMb}`);
  setFlagsFromString(`--max-heap-size=${heapMb}`);
};
/**
 * Before each isolate of a limit ≥ 128 MiB: Node's own young generation (16 MiB semi-spaces), carved
 * from the old generation so the heap size stays isolated-vm's. Fewer scavenges between a rejection
 * and isolated-vm's epilogue, which may take its weak record
 * (`backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`): fewer lost, not none. V8 then
 * reaches its old-generation limit before isolated-vm's check, so whether a program over its limit
 * completes moves by shape (README §API); below 128 the carve, up to half the heap, also ended programs under their
 * limit — there isolated-vm's own sizing. Flags are read as an isolate is made; only this thread makes them.
 */
const youngRoom = (limitMb: number): void => {
  if (limitMb < 128) {
    young(0, 0);
    return;
  }
  let heapMb = heapSizes.get(limitMb);
  if (heapMb === undefined) {
    young(0, 0);
    const probe = new ivm.Isolate({ memoryLimit: limitMb });
    heapMb = Math.floor(probe.getHeapStatisticsSync().heap_size_limit / 2 ** 20);
    probe.dispose();
    heapSizes.set(limitMb, heapMb);
  }
  young(16, heapMb);
};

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
/** V8 code cache of the guest bundle, produced by this worker's first compile. */
let cachedData: ivm.ExternalCopy<ArrayBuffer> | undefined;
/** The compile producing the cache: concurrent first calls wait for it instead of compiling cold too. */
let producing: Promise<unknown> | undefined;

interface Live {
  readonly limitMb: number;
  /** The only call of a solo worker (a rerun): its worker's exhaustion is its own. */
  readonly solo: boolean;
  readonly isolate: ivm.Isolate;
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
/** Templates by key (ADR-0572 §1): their packs, outside every isolate, for this worker's life. */
const templates = new Map<string, ivm.ExternalCopy<ArrayBuffer>>();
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
    if (live.size === 0) sampleLeft();
  };
  setTimeout(check, 1);
};
/** One RSS read (templates left out): what finished calls left, and the retirement above 256 MiB (B > 256 MiB ⇒ retired). */
const sampleLeft = (): void => {
  if (settling) return;
  const rss = ownRss();
  leftBytes = Math.min(rss - pendingBytes(), idleCeilingBytes);
  if (rss > RECYCLE_RSS_BYTES) retire();
};
/** `id` leaves `live`; the last one out samples what the finished calls left. */
const leave = (id: number): void => {
  live.delete(id);
  if (live.size > 0) return;
  idleCeilingBytes = rssCeilingBytes([busyAllowanceMb], busyBaseBytes);
  sampleLeft();
  // Again once its isolate is disposed (that immediate was queued first): what stays.
  setImmediate(() => live.size === 0 && sampleLeft());
};
let retiring = false;
const retire = (): void => {
  if (retiring) return;
  retiring = true;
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

  let rejection: ivm.Reference<(reason: unknown) => void> | undefined;
  // Host calls (ADR-0591): the run's function names, its calls in flight (id → bytes).
  const functions = request.functions ?? [];
  const hostCalls = new Map<number, number>();
  let hostBytes = 0;
  let nextHostCall = 1;
  const guestSettle: { ref?: ivm.Reference<(id: number, ok: boolean, value: unknown) => void> } =
    {};
  youngRoom(request.memoryLimitMb);
  const isolate = new ivm.Isolate({
    memoryLimit: request.memoryLimitMb,
    // V8 cannot recover this process: report the culprit, then the consumer reruns the rest.
    onCatastrophicError: () => {
      // A sandbox run's restore or capture that kills V8 is its refused state (ADR-0568 §3).
      if (state.stateWork === undefined) state.report(KIND.memory, new Uint8Array(0));
      else state.refuse(state.stateWork);
      dieAfterFlush();
    },
    // `import()` is a gap this host cannot serve, and a rejection the guest may
    // never observe (it can drain first, or swallow it): the run ends here,
    // loudly; the guest's promise rejects too, with no worker frame in its stack.
    importModuleDynamically: () => {
      output.write(2, new TextEncoder().encode(`Error: ${IMPORT_GAP}\n`));
      state.report(KIND.exit, Uint8Array.of(1));
      throw importGapError();
    },
    onUnhandledRejection: (reason: unknown) => {
      try {
        rejection?.applyIgnored(undefined, [reason], { arguments: { copy: true } });
      } catch {
        try {
          rejection?.applyIgnored(undefined, [UNCOPYABLE_REJECTION]);
        } catch {
          // The isolate is gone: its call already has its terminal frame.
        }
      }
    },
  });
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
      guestSettle.ref
        ?.apply(undefined, [request.id, request.ok, value], { arguments: { copy: true } })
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
    const context = await isolate.createContext();
    const jail = context.global;
    // Bound once the bundle has loaded; the bundle arms no timer while loading.
    const guestFire: { ref?: ivm.Reference<(id: number) => void> } = {};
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
      fire: (timer) => guestFire.ref?.apply(undefined, [timer]),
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
    const names = Object.keys(bridge.functions);
    for (const [name, fn] of Object.entries(bridge.functions)) {
      await jail.set(`__riftyHost_${name}`, new ivm.Callback(fn));
    }
    await context.eval(`{
      const bridge = { timeOrigin: ${bridge.timeOrigin}, allowSharedArrayBuffer: ${request.allowSharedArrayBuffer !== false}, functions: Object.freeze(${JSON.stringify(functions)}) };
      for (const name of ${JSON.stringify(names)}) {
        bridge[name] = globalThis['__riftyHost_' + name];
        delete globalThis['__riftyHost_' + name];
      }
      Object.defineProperty(globalThis, '__riftyIsolateHost', { value: Object.freeze(bridge), configurable: true });
    }`);
    if (cachedData === undefined && producing !== undefined) await producing.catch(() => {});
    const compiling = isolate.compileScript(guestSource, {
      filename: 'rifty-isolate-guest.js',
      ...(cachedData === undefined ? { produceCachedData: true } : { cachedData }),
    });
    if (cachedData === undefined) producing = compiling;
    const script = await compiling;
    // isolated-vm sets these on the script; its typings omit them.
    const cache = script as ivm.Script & ivm.CachedDataResult & { cachedDataRejected?: boolean };
    if (cachedData === undefined) cachedData = cache.cachedData;
    else if (cache.cachedDataRejected === true) cachedData = undefined;
    await script.run(context);
    const guest = await jail.get('__riftyGuest', { reference: true });
    guestFire.ref = await guest.get('fire', { reference: true });
    if (functions.length > 0) guestSettle.ref = await guest.get('settle', { reference: true });
    rejection = await guest.get('rejection', { reference: true });
    const sandbox = request.sandbox;
    const start = await guest.get(sandbox ? 'runFile' : 'run', { reference: true });
    const status = await guest.get('status', { reference: true });
    const snapshotOptions = { template: null, maxBytes: sandbox?.maxFsBytes ?? 0 };
    const snapshot = sandbox ? await guest.get('snapshot', { reference: true }) : undefined;
    if (sandbox) {
      const layer = sandbox.template === undefined ? undefined : templates.get(sandbox.template);
      if (sandbox.template !== undefined && layer === undefined)
        throw new Error(`no template ${sandbox.template} on this worker`);
      const restore = await guest.get(layer === undefined ? 'restore' : 'restoreLayered', {
        reference: true,
      });
      // Decoding and copying the state into the isolate is the restore.
      state.stateWork = 0;
      try {
        // An exact buffer of the state (`RequestReader`).
        if (layer === undefined)
          await restore.apply(undefined, [stateBytes, snapshotOptions], {
            arguments: { copy: true },
          });
        // The template: one copy of its pack into this fresh isolate (ADR-0572 §3).
        else
          await restore.apply(undefined, [
            layer.copyInto(),
            new ivm.ExternalCopy(stateBytes).copyInto({ release: true }),
            new ivm.ExternalCopy(snapshotOptions).copyInto({ release: true }),
          ]);
      } catch {
        // Before any guest code: the bundle's own refusal, or the isolate's memory.
        if (state.cancelled) throw new Error('cancelled');
        state.unwound = true;
        state.refuse(0);
        return;
      }
      state.stateWork = undefined;
    }
    await jail.delete('__riftyGuest');
    // From here a failure is the guest's run, not this worker's wiring.
    started = true;
    state.holdsState = false;
    // The status crosses as ONE PRIMITIVE and is judged HERE, in the worker's
    // realm (ADR-0557 §6): a number resolves a promise with no lookup in the
    // guest realm, so a poisoned prototype there cannot rewrite it.
    let code: unknown = await start.apply(
      undefined,
      sandbox ? [sandbox.path, [...sandbox.args]] : [request.code],
      {
        arguments: { copy: true },
        result: { promise: true, copy: true },
      },
    );
    // A natural exit: Node reads the status after its 'exit' listeners' rejections ran.
    while (code === NATURAL_EXIT)
      code = await status.apply(undefined, [], { result: { copy: true } });
    state.status = exitStatus(code);
    if (sandbox && snapshot && !state.reported) {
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
        bytes = await snapshot.apply(undefined, [captureOptions], {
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
  if (!state.isolate.isDisposed) state.isolate.dispose();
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
    // Counted first: the move below detaches the buffer.
    heldBytes += bytes.byteLength;
    // Its bytes move into the copy (no second copy); they stay this worker's.
    templates.set(
      request.key,
      new ivm.ExternalCopy(bytes.buffer as ArrayBuffer, { transferOut: true }),
    );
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
