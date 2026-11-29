// Worker preload of the phase probe (`consumer.mjs` adds `--import` of this file to each worker's
// argv). Product code untouched: `isolated-vm` is frozen, so `dist/child.js`'s import of it
// resolves to `ivm.mjs`, a timing proxy; stdin chunks and fd-3 frames are seen beside the worker's
// own handlers. One JSON line per event, `t` = CLOCK_MONOTONIC ms (the consumer's clock too).
import { openSync, writeSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { Socket } from 'node:net';

const dir = new URL(import.meta.url).searchParams.get('dir');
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

// The call whose request line is arriving / was parsed last (the worker parses lines in order).
let arriving;
let lineStart = true;
const LARGE = 1 << 20;
const stdinOn = process.stdin.on.bind(process.stdin);
process.stdin.on = (event, listener) => {
  if (event === 'data') emit(undefined, 'ready');
  if (event === 'data')
    stdinOn('data', (chunk) => {
      const t = now();
      let from = 0;
      for (;;) {
        if (lineStart) {
          const head = chunk.subarray(from, from + 256).toString('latin1');
          const m = /^\{"type":"(run|cancel)"[^}]*?"call":(\d+)/.exec(head);
          arriving = m && m[1] === 'run' ? Number(m[2]) : undefined;
          if (arriving !== undefined) emit(arriving, 'in0', { t });
          lineStart = false;
        }
        const nl = chunk.indexOf(10, from);
        if (nl < 0) break;
        if (arriving !== undefined) emit(arriving, 'in1', { t, tcpu: tcpu() });
        lineStart = true;
        from = nl + 1;
        if (from >= chunk.length) break;
      }
    });
  return stdinOn(event, listener);
};

const parse = JSON.parse;
JSON.parse = (text, reviver) => {
  if (typeof text !== 'string' || text.length < LARGE) return parse(text, reviver);
  const t0 = now();
  const c0 = tcpu();
  const value = parse(text, reviver);
  emit(value?.call, 'parse', { t0, tcpu: tcpu() - c0 });
  // `run(request)` creates its isolate synchronously after this (`ivm.mjs` tags it).
  globalThis.__riftyPhaseCall = value?.call;
  return value;
};
// `decodeState`: the base64 of a request's state, right before its restore (`ivm.mjs` attributes it).
const from = Buffer.from;
Buffer.from = function (value, encoding, length) {
  if (encoding !== 'base64' || typeof value !== 'string' || value.length < LARGE)
    return from.call(this, value, encoding, length);
  const t0 = now();
  const c0 = tcpu();
  const out = from.call(this, value, encoding);
  globalThis.__riftyPhaseDecode = { t0, t1: now(), tcpu: tcpu() - c0 };
  return out;
};

// Frames out on fd 3: `[u32 length][u8 kind][u32 call]` at the head of each write.
const KINDS = { 2: 'exit', 3: 'memory', 4: 'error', 6: 'state', 7: 'refused' };
const write = Socket.prototype.write;
Socket.prototype.write = function (data, encoding, cb) {
  if (this === process.stdout || this === process.stderr || !(data instanceof Uint8Array))
    return write.call(this, data, encoding, cb);
  const kind = KINDS[data[4]];
  if (kind === undefined || data.byteLength < 9) return write.call(this, data, encoding, cb);
  const call = new DataView(data.buffer, data.byteOffset).getUint32(5);
  emit(call, `${kind}W`, { bytes: data.byteLength });
  const done = typeof encoding === 'function' ? encoding : cb;
  return write.call(this, data, (error) => {
    emit(call, `${kind}F`);
    done?.(error);
  });
};
