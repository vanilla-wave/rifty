// Worker preload of the phase probe (`consumer.mjs` adds `--import` of this file to each worker's
// argv). Product code untouched: `isolated-vm` is frozen, so `dist/child.js`'s import of it
// resolves to `ivm.mjs`, a timing proxy; stdin chunks and fd-3 frames are seen beside the worker's
// own handlers. One JSON line per event, `t` = CLOCK_MONOTONIC ms (the consumer's clock too).
import { openSync, writeSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net, { Socket } from 'node:net';

const params = new URL(import.meta.url).searchParams;
const dir = params.get('dir');
// `rss=1`: the worker's RSS at each exit frame, 200 ms later (its isolate disposed) and after a full
// GC (`--expose-gc`, added by `consumer.mjs`) — what a finished run leaves (PR #500 review).
const rss = params.get('rss') === '1';
const fd = openSync(`${dir}/worker-${process.pid}.jsonl`, 'a');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const tcpu = () => {
  const u = process.threadCpuUsage();
  return (u.user + u.system) / 1000;
};
const emit = (call, ev, extra) =>
  writeSync(fd, `${JSON.stringify({ p: process.pid, call, ev, t: now(), ...extra })}\n`);
globalThis.__riftyPhaseEmit = emit;
// The process is up (this preload runs first); `ready` below: the worker listens on stdin.
emit(undefined, 'start', { uptime: process.uptime() * 1000 });

const shim = new URL('./ivm.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'isolated-vm' && context.parentURL?.endsWith('/dist/child.js'))
      return { url: shim, shortCircuit: true };
    return next(specifier, context);
  },
});

// A request on stdin: its line, then the raw bytes it declares (`RequestReader`). `in0`: the first
// chunk of a run's line; `in1`: the chunk that made the request whole, its bytes included.
let arriving;
/** Bytes of the arriving request's state still to come. */
let body = 0;
/** The line so far, its last 64 characters. */
let tail = '';
let lineStart = true;
const onChunk = (chunk) => {
  const t = now();
  for (let from = 0; from < chunk.length; ) {
    if (body > 0) {
      const n = Math.min(body, chunk.length - from);
      body -= n;
      from += n;
      if (body === 0 && arriving !== undefined) emit(arriving, 'in1', { t, tcpu: tcpu() });
      continue;
    }
    if (lineStart) {
      const m = /^\{"type":"run"[^}]*?"call":(\d+)/.exec(
        chunk.subarray(from, from + 256).toString('latin1'),
      );
      arriving = m ? Number(m[1]) : undefined;
      if (arriving !== undefined) emit(arriving, 'in0', { t });
      lineStart = false;
      tail = '';
    }
    const nl = chunk.indexOf(10, from);
    const end = nl < 0 ? chunk.length : nl;
    tail = (tail + chunk.subarray(Math.max(from, end - 64), end).toString('latin1')).slice(-64);
    from = end;
    if (nl < 0) break;
    from = nl + 1;
    lineStart = true;
    body = arriving === undefined ? 0 : Number(/"bytes":(\d+)/.exec(tail)?.[1] ?? 0);
    if (body === 0 && arriving !== undefined) emit(arriving, 'in1', { t, tcpu: tcpu() });
  }
};
// The worker reads fd 0 through its own `Socket`'s `onread` (one reused buffer): seen before it.
const RealSocket = net.Socket;
net.Socket = class extends RealSocket {
  constructor(options) {
    if (options?.fd === 0 && options.onread !== undefined) {
      emit(undefined, 'ready');
      const { buffer, callback } = options.onread;
      super({
        ...options,
        onread: {
          buffer,
          callback: (n, buf) => {
            onChunk(Buffer.from(buf.buffer, buf.byteOffset, n));
            return callback(n, buf);
          },
        },
      });
    } else super(options);
  }
};
syncBuiltinESMExports();

const parse = JSON.parse;
JSON.parse = (text, reviver) => {
  const value = parse(text, reviver);
  // `run(request)` creates its isolate synchronously once the request is whole (`ivm.mjs` tags it).
  if (value?.type === 'run') globalThis.__riftyPhaseCall = value.call;
  return value;
};

// Frames out on fd 3: `[u32 length][u8 kind][u32 call]` at the head of each write.
const KINDS = { 2: 'exit', 3: 'memory', 4: 'error', 6: 'state', 7: 'refused' };
const write = Socket.prototype.write;
Socket.prototype.write = function (data, encoding, cb) {
  if (this === process.stdout || this === process.stderr || !(data instanceof Uint8Array))
    return write.call(this, data, encoding, cb);
  // `rss=1`: the worker keeps running to be sampled — its `retire` frame is held back (recorded).
  if (rss && data.byteLength === 9 && data[4] === 5) {
    emit(undefined, 'retire', { mib: Math.round(process.memoryUsage.rss() / 2 ** 20) });
    return true;
  }
  const kind = KINDS[data[4]];
  if (kind === undefined || data.byteLength < 9) return write.call(this, data, encoding, cb);
  const call = new DataView(data.buffer, data.byteOffset).getUint32(5);
  emit(call, `${kind}W`, { bytes: data.byteLength });
  if (rss && kind === 'exit') {
    const mib = () => Math.round(process.memoryUsage.rss() / 2 ** 20);
    emit(call, 'rss', { at: 'exit frame', mib: mib() });
    setTimeout(() => {
      emit(call, 'rss', { at: '+200 ms', mib: mib() });
      globalThis.gc?.();
      emit(call, 'rss', { at: 'after gc()', mib: mib() });
    }, 200);
  }
  const done = typeof encoding === 'function' ? encoding : cb;
  return write.call(this, data, (error) => {
    emit(call, `${kind}F`);
    done?.(error);
  });
};
