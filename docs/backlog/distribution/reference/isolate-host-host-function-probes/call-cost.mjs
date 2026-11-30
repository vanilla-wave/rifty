// Probe (goal isolate-host-guest-calls-host-functions, research.md): the price of one host call over rifty's
// process shape — guest isolate in a worker process, the host function in the consumer process. Raw
// isolated-vm + a probe wire shaped like protocol.ts (frames worker → consumer on fd 3, requests back on
// stdin); not rifty's worker. Compares with the same call in one process, measures bytes both ways, the
// blocking form and whether a blocked isolate delays a neighbour isolate in the same worker.
// Usage: node --no-node-snapshot call-cost.mjs <packages/isolate-host dir>
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
const require = createRequire(`${dir}/`);
const ivm = require('isolated-vm');
const MiB = 1024 * 1024;

// Frame: u32be length, u8 kind, u32be id, payload. Kinds: 1 JSON call/reply, 2 raw bytes, 3 JSON {b64}.
function frame(kind, id, payload) {
  const out = Buffer.allocUnsafe(9 + payload.byteLength);
  out.writeUInt32BE(payload.byteLength, 0);
  out[4] = kind;
  out.writeUInt32BE(id, 5);
  out.set(payload, 9);
  return out;
}
// Growth by doubling, as protocol.ts FrameReader (a concat per chunk is quadratic on big frames).
function reader(onFrame) {
  let buf = Buffer.allocUnsafe(65536);
  let len = 0;
  return (chunk) => {
    if (len + chunk.length > buf.length) {
      const grown = Buffer.allocUnsafe(Math.max(len + chunk.length, buf.length * 2));
      buf.copy(grown, 0, 0, len);
      buf = grown;
    }
    chunk.copy(buf, len);
    len += chunk.length;
    let at = 0;
    while (len - at >= 9) {
      const size = buf.readUInt32BE(at);
      if (len - at - 9 < size) break;
      onFrame(
        buf[at + 4],
        buf.readUInt32BE(at + 5),
        Buffer.from(buf.subarray(at + 9, at + 9 + size)),
      );
      at += 9 + size;
    }
    buf.copy(buf, 0, at, len);
    len -= at;
  };
}

// Guest side: a promise per call, settled by the embedder through __settle.
const GUEST = `
  const pending = new Map(); let next = 1;
  globalThis.__settle = (id, ok, v) => { const p = pending.get(id); pending.delete(id); ok ? p.res(v) : p.rej(new Error(v)); };
  globalThis.host = (kind, arg) => new Promise((res, rej) => { const id = next++; pending.set(id, { res, rej }); __send(id, kind, arg); });
  globalThis.hostSync = (arg) => JSON.parse(__sendSync.applySyncPromise(undefined, [arg], { arguments: { copy: true } }));
`;

async function guestIsolate(send, sendSync) {
  const isolate = new ivm.Isolate({ memoryLimit: 768 });
  const context = await isolate.createContext();
  const g = context.global;
  await g.set('__send', new ivm.Callback(send));
  await g.set('__now', new ivm.Callback(() => performance.now()));
  if (sendSync) await g.set('__sendSync', new ivm.Reference(sendSync));
  await context.eval(GUEST);
  const settle = await g.get('__settle', { reference: true });
  const reply = (id, ok, v) =>
    settle.apply(undefined, [id, ok, v], { arguments: { copy: true } }).catch(() => {});
  return { isolate, context, reply };
}

const SMALL_ARG = { quarter: 'Q3', region: 'EU' };
const SMALL_RESULT = { quarter: 'Q3', sales: [120, 98, 143, 77, 201, 64, 88, 150, 132, 99] };
const SEQ = `(async () => { const n = 2000; const lat = []; for (let i = 0; i < n; i++) { const t = __now(); await host(1, ${JSON.stringify(SMALL_ARG)}); lat.push(__now() - t); }
  lat.sort((a, b) => a - b); return JSON.stringify({ meanUs: Math.round(lat.reduce((a, b) => a + b) / n * 1000), p50Us: Math.round(lat[n / 2] * 1000), p99Us: Math.round(lat[Math.floor(n * 0.99)] * 1000) }); })()`;
const CONC = `(async () => { const t = __now(); await Promise.all(Array.from({ length: 1000 }, () => host(1, ${JSON.stringify(SMALL_ARG)}))); const ms = __now() - t; return JSON.stringify({ calls: 1000, ms: Math.round(ms), perSec: Math.round(1000 / ms * 1000) }); })()`;
const UP = (mib) =>
  `(async () => { const b = new Uint8Array(${mib} * ${MiB}).fill(7); const t = __now(); const n = await host(2, b); return JSON.stringify({ mib: ${mib}, ms: Math.round(__now() - t), echoedLength: n }); })()`;
const DOWN = (kind, mib) =>
  `(async () => { const t = __now(); const b = await host(${kind}, ${mib}); return JSON.stringify({ mib: ${mib}, ms: Math.round(__now() - t), ok: b instanceof Uint8Array && b.byteLength === ${mib * MiB} && b[0] === 7 }); })()`;
const SYNC = `(() => { const n = 2000; const lat = []; for (let i = 0; i < n; i++) { const t = __now(); hostSync(${JSON.stringify(SMALL_ARG)}); lat.push(__now() - t); }
  lat.sort((a, b) => a - b); return JSON.stringify({ meanUs: Math.round(lat.reduce((a, b) => a + b) / n * 1000), p50Us: Math.round(lat[n / 2] * 1000), p99Us: Math.round(lat[Math.floor(n * 0.99)] * 1000) }); })()`;

// ---------------------------------------------------------------- worker process
if (process.argv[3] === 'worker') {
  const channel = new Socket({ fd: 3, readable: false, writable: true });
  const replies = new Map(); // id → (kind, payload) for sync waiters
  const out = (kind, id, payload) => channel.write(frame(kind, id, payload));
  const send = (id, kind, arg) => {
    if (kind === 2)
      out(2, id, arg); // bytes up: raw
    else out(1, id, Buffer.from(JSON.stringify({ kind, arg })));
  };
  let syncId = 1e9;
  const sendSync = (arg) =>
    new Promise((resolve) => {
      const id = syncId++;
      replies.set(id, resolve);
      out(1, id, Buffer.from(JSON.stringify({ kind: 1, arg })));
    });
  const guest = await guestIsolate(send, sendSync);
  process.stdin.on(
    'data',
    reader((kind, id, payload) => {
      const waiter = replies.get(id);
      if (waiter) {
        replies.delete(id);
        waiter(payload.toString());
        return;
      }
      if (kind === 1) guest.reply(id, true, JSON.parse(payload.toString()));
      else if (kind === 2) guest.reply(id, true, new Uint8Array(payload));
      else if (kind === 3) {
        const exact = Buffer.from(JSON.parse(payload.toString()).b64, 'base64');
        guest.reply(id, true, new Uint8Array(exact));
      }
    }),
  );
  const ctl = async (line) => {
    const { op, code } = JSON.parse(line);
    if (op === 'neighbour') {
      // Isolate A blocks in applySyncPromise (the consumer answers in 500 ms); isolate B evals meanwhile.
      const b = await guestIsolate(() => {});
      const blocked = guest.context.eval('hostSync({ slow: true })');
      const lat = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 450) {
        const t = performance.now();
        await b.context.eval(
          '(() => { let s = 0; for (let i = 0; i < 1e5; i++) s += i; return s; })()',
        );
        lat.push(performance.now() - t);
        await new Promise((r) => setTimeout(r, 10));
      }
      await blocked;
      const blockedMs = Math.round(performance.now() - t0);
      b.isolate.dispose();
      return {
        neighbourEvals: lat.length,
        neighbourMaxMs: +Math.max(...lat).toFixed(2),
        blockedMs,
      };
    }
    return JSON.parse(await guest.context.eval(code, { promise: true }));
  };
  const ctlIn = new Socket({ fd: 4, readable: true, writable: true });
  let pendingLine = '';
  ctlIn.on('data', async (d) => {
    pendingLine += d;
    for (let nl = pendingLine.indexOf('\n'); nl >= 0; nl = pendingLine.indexOf('\n')) {
      const line = pendingLine.slice(0, nl);
      pendingLine = pendingLine.slice(nl + 1);
      ctlIn.write(`${JSON.stringify(await ctl(line))}\n`);
    }
  });
} else {
  // -------------------------------------------------------------- consumer process
  const hostFn = async (arg) =>
    arg?.slow ? new Promise((r) => setTimeout(() => r(SMALL_RESULT), 500)) : SMALL_RESULT;
  const results = {};
  const log = (k, v) => {
    results[k] = v;
    console.log(k.padEnd(34), JSON.stringify(v));
  };
  console.log(`node ${process.version} isolated-vm ${require('isolated-vm/package.json').version}`);

  // 1. In-process baseline: the same guest, the host function in the same process.
  {
    const g = await guestIsolate((id, kind, arg) => {
      if (kind === 2) g.reply(id, true, arg.byteLength);
      else if (kind === 4) g.reply(id, true, new Uint8Array(Buffer.alloc(arg * MiB, 7)));
      else hostFn(arg).then((v) => g.reply(id, true, v));
    });
    log('inproc  small sequential', JSON.parse(await g.context.eval(SEQ, { promise: true })));
    log('inproc  small 1000 concurrent', JSON.parse(await g.context.eval(CONC, { promise: true })));
    for (const mib of [16, 64])
      log(
        'inproc  bytes up (isolate copy only)',
        JSON.parse(await g.context.eval(UP(mib), { promise: true })),
      );
    for (const mib of [16, 64])
      log(
        'inproc  bytes down (isolate copy only)',
        JSON.parse(await g.context.eval(DOWN(4, mib), { promise: true })),
      );
    g.isolate.dispose();
  }

  // 2. Worker process: frames on fd 3, replies on stdin, control on fd 4.
  const child = spawn(
    process.execPath,
    ['--no-node-snapshot', fileURLToPath(import.meta.url), dir, 'worker'],
    {
      stdio: ['pipe', 'inherit', 'inherit', 'pipe', 'pipe'],
    },
  );
  const ctlQueue = [];
  let ctlBuf = '';
  child.stdio[4].on('data', (d) => {
    ctlBuf += d;
    for (let nl = ctlBuf.indexOf('\n'); nl >= 0; nl = ctlBuf.indexOf('\n')) {
      ctlQueue.shift()(JSON.parse(ctlBuf.slice(0, nl)));
      ctlBuf = ctlBuf.slice(nl + 1);
    }
  });
  const ctl = (msg) =>
    new Promise((r) => {
      ctlQueue.push(r);
      child.stdio[4].write(`${JSON.stringify(msg)}\n`);
    });
  child.stdio[3].on(
    'data',
    reader(async (kind, id, payload) => {
      if (kind === 2) {
        child.stdin.write(frame(1, id, Buffer.from(JSON.stringify(payload.byteLength))));
        return;
      }
      const { kind: k, arg } = JSON.parse(payload.toString());
      if (k === 1) {
        const v = await hostFn(arg);
        child.stdin.write(frame(1, id, Buffer.from(JSON.stringify(v))));
      } else if (k === 4) {
        child.stdin.write(frame(2, id, Buffer.alloc(arg * MiB, 7)));
      } else if (k === 5) {
        const b64 = Buffer.alloc(arg * MiB, 7).toString('base64');
        child.stdin.write(frame(3, id, Buffer.from(JSON.stringify({ b64 }))));
      }
    }),
  );
  log('worker  small sequential', await ctl({ code: SEQ }));
  log('worker  small 1000 concurrent', await ctl({ code: CONC }));
  for (const mib of [1, 16, 64])
    log('worker  bytes up (guest→host) raw', await ctl({ code: UP(mib) }));
  for (const mib of [1, 16, 64]) log('worker  bytes down raw', await ctl({ code: DOWN(4, mib) }));
  for (const mib of [1, 16, 64])
    log('worker  bytes down base64-in-JSON', await ctl({ code: DOWN(5, mib) }));
  log('worker  blocking sequential', await ctl({ code: SYNC }));
  log('worker  blocked A, neighbour B', await ctl({ op: 'neighbour' }));
  child.kill();
}
