/**
 * Consumer ↔ worker wire (ADR-0557 §6, pool ADR). Consumer → worker: on the worker's
 * stdin, a JSON line per request; raw bytes of it (a sandbox run's state, a template's pack) come
 * before its line, a `bytes` line and that many of them — the worker trusts its consumer. Worker → consumer:
 * length-framed binary frames on fd 3, parsed by the consumer itself — no Node
 * IPC deserializer between a possibly escaped worker and the consumer.
 *
 * Frame: u32be payload length, u8 kind, u32be call, payload.
 *   output: [fd 1|2][truncated 0|1][bytes…]   exit: [code]
 *   memory: (empty)   error: utf8 text (≤ MAX_ERROR_TEXT)
 *   retire: (empty, call 0) — send this worker no new call
 *   state: snapshot bytes (≤ the call's maxFsBytes) — a sandbox run's end state (ADR-0568)
 *   refused: [reason] — a sandbox run's state was not restored or captured (REFUSED)
 *   gone: (empty) — after its terminal frame, the call's isolate has stopped: its slot is free
 *   call: u32be id, u32be index, value bytes — the run's guest called host function `index` (ADR-0591)
 *
 * Per call: output frames, for a sandbox run at most one state or refused
 * frame, then exactly one terminal frame (exit, memory or error), then one gone
 * frame once its isolate has stopped; for a call the consumer cancelled it only ends its addressing. Call frames
 * come among the output frames, never after the terminal one. Truncation rides output frames only
 * (a flip with no new bytes is its own frame): a terminal frame is always
 * preceded by the flush of what came before.
 */
export interface RunRequest {
  readonly allowSharedArrayBuffer?: boolean;
  readonly type: 'run';
  readonly call: number;
  readonly code: string;
  readonly memoryLimitMb: number;
  readonly maxOutputBytes: number;
  /** Set on a solo worker's only call: the worker's exhaustion is attributed to it. */
  readonly solo?: true;
  /** A sandbox run (ADR-0568): `node <path> [args]` over `state` instead of `code`. */
  readonly sandbox?: SandboxRun;
  /** The names of the run's host functions (ADR-0591), by index; omitted: none. */
  readonly functions?: readonly string[];
}

/**
 * Its state comes before the request's line (`BytesLine`): ADR-0567 snapshot bytes, or over a
 * template the layered state (ADR-0572 §5) of a sandbox over the template this worker holds as `template`.
 */
export interface SandboxRun {
  readonly path: string;
  readonly args: readonly string[];
  /** A template's key, sent to this worker before (`TemplateRequest`). */
  readonly template?: string;
  /** The snapshot codec's bound, both directions. */
  readonly maxFsBytes: number;
}

/** The consumer settled `call` at its deadline: dispose its isolate. */
export interface CancelRequest {
  readonly type: 'cancel';
  readonly call: number;
}

/** A template's pack (ADR-0572 §1), its raw bytes before the line: the worker keeps it by `key` for its life. */
export interface TemplateRequest {
  readonly type: 'template';
  readonly key: string;
}

/**
 * Host call `id` of run `call` settled (ADR-0591 §7): `ok`, its value's bytes before the line; else
 * `error`, which the guest's error is made from. A run the worker no longer holds drops it.
 */
export interface ResultRequest {
  readonly type: 'result';
  readonly call: number;
  readonly id: number;
  readonly ok: boolean;
  readonly error?: HostCallError;
}

/** A failed host call as the guest gets it: `name` its class, `message`, a `code` if any. */
export interface HostCallError {
  readonly name: 'Error' | 'TypeError' | 'RangeError';
  readonly message: string;
  readonly code?: string | number;
}

export type WorkerRequest = RunRequest | CancelRequest | TemplateRequest | ResultRequest;

/** The raw bytes of the next request, `bytes` of them, follow this line. */
export interface BytesLine {
  readonly type: 'bytes';
  readonly bytes: number;
}

export const FRAME_CHANNEL_FD = 3;
export const MAX_ERROR_TEXT = 4096;
export const KIND = {
  output: 1,
  exit: 2,
  memory: 3,
  error: 4,
  retire: 5,
  state: 6,
  refused: 7,
  gone: 8,
  call: 9,
} as const;
/** `refused` payload byte → the result's `stateRefused` code (ADR-0568 §3). */
export const REFUSED = [
  'ERR_ISOLATE_HOST_SANDBOX_RESTORE',
  'ERR_ISOLATE_HOST_SANDBOX_CAPTURE',
  'ERR_FS_SNAPSHOT_TOO_LARGE',
] as const;
export const HEADER = 9;
/** Calls the consumer places on one worker at once (pool ADR). */
export const SHARD = 4;
/** A disposed isolate still running after this retires its worker (pool ADR). */
export const STUCK_GRACE_MS = 1000;
/** An idle worker above this RSS retires; it is also the least RSS base each call's allowance adds to. */
export const RECYCLE_RSS_BYTES = 256 * 1024 * 1024;

/**
 * The worker's RSS ceiling for calls with these memory limits: `baseBytes` (256 MiB, or the RSS
 * the worker held when it went busy) + 3 × the sum (ADR-0557 §3, summed; ADR-0563 §5).
 */
export function rssCeilingBytes(
  memoryLimitsMb: Iterable<number>,
  baseBytes = RECYCLE_RSS_BYTES,
): number {
  let sum = 0;
  for (const mb of memoryLimitsMb) sum += mb;
  return baseBytes + 3 * sum * 1024 * 1024;
}

export function frame(kind: number, call: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.byteLength);
  out[4] = kind;
  view.setUint32(5, call);
  out.set(payload, HEADER);
  return out;
}

/**
 * Incremental parser for untrusted worker frames. A header announcing more than
 * the frame may legally carry — or a call/kind the consumer refuses — is
 * refused before its payload is buffered, so the parser holds at most one legal
 * frame.
 */
export class FrameReader {
  #buf = new Uint8Array(0);
  #len = 0;
  /** `maxPayload(kind, call)` → the largest payload this frame may legally have now, or a violation. */
  constructor(private readonly maxPayload: (kind: number, call: number) => number | string) {}

  /**
   * Feed bytes, handing each complete frame to `onFrame` as it is parsed, so
   * parsing and handling interleave (the caller ignores frames once it gave up
   * on the worker). Returns a violation, or null.
   */
  push(
    chunk: Uint8Array,
    onFrame: (kind: number, call: number, payload: Uint8Array) => string | undefined,
  ): string | null {
    if (this.#len + chunk.byteLength > this.#buf.byteLength) {
      const grown = new Uint8Array(
        Math.max(this.#len + chunk.byteLength, this.#buf.byteLength * 2, 64),
      );
      grown.set(this.#buf.subarray(0, this.#len));
      this.#buf = grown;
    }
    this.#buf.set(chunk, this.#len);
    this.#len += chunk.byteLength;
    let at = 0;
    while (this.#len - at >= HEADER) {
      const view = new DataView(this.#buf.buffer, at, HEADER);
      const length = view.getUint32(0);
      const kind = view.getUint8(4);
      const call = view.getUint32(5);
      const max = this.maxPayload(kind, call);
      if (typeof max === 'string') return max;
      // Refused before buffering its payload: the reader never holds an illegal frame.
      if (length > max) return `frame length ${length} > ${max}`;
      if (this.#len - at - HEADER < length) break;
      // Copy: nothing handed out aliases the reader's buffer.
      const payload = new Uint8Array(this.#buf.subarray(at + HEADER, at + HEADER + length));
      at += HEADER + length;
      const bad = onFrame(kind, call, payload);
      if (bad !== undefined) return bad;
    }
    this.#buf.copyWithin(0, at, this.#len);
    this.#len -= at;
    if (this.#buf.byteLength > 4096 && this.#len < this.#buf.byteLength / 4) {
      this.#buf = new Uint8Array(this.#buf.subarray(0, Math.max(this.#len, 64)));
    }
    return null;
  }
}

/**
 * The worker's side of its stdin: JSON lines. A `bytes` line declares the raw bytes that follow
 * it, a sandbox run's state or a template's pack, and its own line comes after them: a request is whole, parsed
 * and handed over in one step, at its line's end, so nothing of it is ever parsed and no call's.
 * Linear in the input: a line is scanned once and joined once; bytes are copied once, as they
 * arrive, into a buffer of exactly their size — never a view of a larger one (isolated-vm copies a
 * view's whole backing store into the isolate, ADR-0568 step 0 S2). `pendingBytes` is what it holds
 * of a request still arriving, exactly: those bytes belong to no call yet. It keeps nothing of the
 * buffer it was handed (a line's pieces are copied too): the caller reads into one. A malformed
 * wire throws: the consumer wrote it, so the worker ends.
 */
export class RequestReader {
  #line: Buffer[] = [];
  /** The bytes of the request whose line has not arrived. */
  #body: { readonly bytes: Uint8Array; filled: number } | undefined;
  pendingBytes = 0;
  constructor(private readonly onRequest: (request: WorkerRequest, bytes?: Uint8Array) => void) {}

  push(data: Buffer): void {
    let from = 0;
    while (from < data.length) {
      const body = this.#body;
      if (body !== undefined && body.filled < body.bytes.byteLength) {
        const n = Math.min(body.bytes.byteLength - body.filled, data.length - from);
        body.bytes.set(data.subarray(from, from + n), body.filled);
        body.filled += n;
        this.pendingBytes += n;
        from += n;
        continue;
      }
      const nl = data.indexOf(10, from);
      if (nl < 0) {
        this.#line.push(Buffer.from(data.subarray(from)));
        this.pendingBytes += data.length - from;
        return;
      }
      this.#line.push(data.subarray(from, nl));
      const line = JSON.parse(Buffer.concat(this.#line).toString('utf8')) as
        | WorkerRequest
        | BytesLine;
      this.#line = [];
      from = nl + 1;
      this.pendingBytes = 0;
      if (line.type === 'bytes') {
        if (body !== undefined || !Number.isSafeInteger(line.bytes) || line.bytes < 1)
          throw new TypeError(`isolate-host wire: malformed bytes line (${String(line.bytes)})`);
        // Allocated zeroed and filled as the bytes arrive: resident as they are read.
        this.#body = { bytes: new Uint8Array(line.bytes), filled: 0 };
        continue;
      }
      this.#body = undefined;
      const takesBytes =
        line.type === 'template' ||
        (line.type === 'run' && line.sandbox !== undefined) ||
        (line.type === 'result' && line.ok);
      if ((body !== undefined) !== takesBytes)
        throw new TypeError(
          'isolate-host wire: bytes without a request that takes them, or one without them',
        );
      this.onRequest(line, body?.bytes);
    }
  }
}
