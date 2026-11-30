// Phase probe of a sandbox `exec` (docs/backlog/distribution/reference/isolate-host-exec-phases):
// a test-only preload of the consumer, product code untouched.
//
//   node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=<out dir>" \
//     scripts/measure-template.mjs <artifact> --concurrent N --file pdf.cjs --phases
//
// Sees the codec's encode / decode (`dist/codec.js` loaded through a shim), each worker's stdin
// writes and fd-3 frames beside the pool's own handlers, and adds `worker.mjs` to each worker's
// argv. Events are `{ call, ev, t }`, `t` = CLOCK_MONOTONIC ms, the workers' clock too.
import childProcess from 'node:child_process';
import { registerHooks, syncBuiltinESMExports } from 'node:module';

const params = new URL(import.meta.url).searchParams;
const dir = params.get('dir');
const rss = params.get('rss') === '1';
const workerPreload = new URL(
  `./worker.mjs?dir=${encodeURIComponent(dir)}${rss ? '&rss=1' : ''}`,
  import.meta.url,
).href;
const now = () => Number(process.hrtime.bigint()) / 1e6;
const tcpu = () => {
  const u = process.threadCpuUsage();
  return (u.user + u.system) / 1000;
};
const events = [];
/** ms of the pool's own fd-3 `data` handler, by the call whose frame the chunk ended in. */
const rx = new Map();
const emit = (call, ev, extra) => events.push({ p: 'c', call, ev, t: now(), ...extra });
globalThis.__riftyPhases = { dir, events, rx, emit, tcpu, now };

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/dist/codec.js')) return next(url, context);
    const real = JSON.stringify(`${url}?real`);
    const source = `import * as real from ${real};
export * from ${real};
const span = (ev, fn) => {
  const { emit, now, tcpu } = globalThis.__riftyPhases;
  const t0 = now(), c0 = tcpu();
  try { return fn(); } finally { emit(undefined, ev, { t0, tcpu: tcpu() - c0 }); }
};
export function snapshotFs(...a) { return span('enc', () => real.snapshotFs(...a)); }
export function restoreFs(...a) { return span('dec', () => real.restoreFs(...a)); }
`;
    return { format: 'module', source, shortCircuit: true };
  },
});

const NAMES = { 2: 'x', 3: 'memory', 4: 'error', 5: 'retire', 7: 'refused', 8: 'g' };

function instrument(child) {
  const stdin = child.stdin;
  const write = stdin.write;
  let current;
  /** Bytes of the current request's state still to be written (its `bytes`). */
  let body = 0;
  stdin.write = function (chunk, encoding, cb) {
    if (chunk instanceof Uint8Array && chunk[0] === 0x7b) {
      const m = /^\{"type":"run"[^}]*?"call":(\d+)/.exec(
        Buffer.from(chunk.buffer, chunk.byteOffset, Math.min(256, chunk.byteLength)).toString(
          'latin1',
        ),
      );
      if (m) {
        current = Number(m[1]);
        emit(current, 'h', { pid: child.pid });
        body = Number(
          /"bytes":(\d+)/.exec(Buffer.from(chunk.subarray(-64)).toString('latin1'))?.[1] ?? 0,
        );
      }
    } else if (body > 0 && chunk instanceof Uint8Array && chunk.byteLength === body) {
      // The state's bytes: the request's last write.
      const call = current;
      body = 0;
      emit(call, 'tw', { buffered: stdin.writableLength, tcpu: tcpu() });
      const done = typeof encoding === 'function' ? encoding : cb;
      return write.call(this, chunk, (error) => {
        emit(call, 'tf');
        done?.(error);
      });
    }
    return write.call(this, chunk, encoding, cb);
  };

  const frames = child.stdio[3];
  let head = Buffer.alloc(0);
  let left = 0;
  let frame;
  const end = (t) => {
    if (frame.kind === 6) emit(frame.call, 's1', { t });
    else if (NAMES[frame.kind] !== undefined)
      emit(frame.call, NAMES[frame.kind], { t, pid: child.pid });
  };
  frames.on('data', (chunk) => {
    const t = now();
    let at = 0;
    while (at < chunk.length) {
      if (left > 0) {
        const n = Math.min(left, chunk.length - at);
        left -= n;
        at += n;
        if (left === 0) end(t);
        continue;
      }
      const need = 9 - head.length;
      head = Buffer.concat([head, chunk.subarray(at, at + need)]);
      at += Math.min(need, chunk.length - at);
      if (head.length < 9) break;
      frame = { len: head.readUInt32BE(0), kind: head[4], call: head.readUInt32BE(5) };
      head = Buffer.alloc(0);
      if (frame.kind === 6) emit(frame.call, 's0', { t, bytes: frame.len });
      left = frame.len;
      if (left === 0) end(t);
    }
  });
  const on = frames.on;
  frames.on = function (event, listener) {
    if (event !== 'data') return on.call(this, event, listener);
    return on.call(this, 'data', (chunk) => {
      const t0 = now();
      try {
        listener(chunk);
      } finally {
        const call = frame?.call;
        rx.set(call, (rx.get(call) ?? 0) + now() - t0);
      }
    });
  };
}

const spawn = childProcess.spawn;
childProcess.spawn = function (command, args, options, ...rest) {
  const entry = Array.isArray(args)
    ? args.findIndex((a) => String(a).endsWith('dist/child.js'))
    : -1;
  if (entry < 0) return spawn.call(this, command, args, options, ...rest);
  const t0 = now();
  const child = spawn.call(
    this,
    command,
    [
      ...args.slice(0, entry),
      ...(rss ? ['--expose-gc'] : []),
      '--import',
      workerPreload,
      ...args.slice(entry),
    ],
    options,
  );
  emit(undefined, 'spawn', { t0, pid: child.pid });
  instrument(child);
  return child;
};
syncBuiltinESMExports();
