// The phases of each `exec` from the probe's events (`consumer.mjs`, `worker.mjs`): consecutive
// spans of one call's timeline, so they add up to its wall time by construction; a call whose
// timeline is incomplete or out of order is reported, not used. Writes `calls.json` (one row per
// call) into the probe's dir and returns the table.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

/** [label, from, to]: a timeline point is `event` (its end) or `event.t0` (its start). */
export const PHASES = [
  ['consumer: waits for its thread (other sandboxes encoding / writing)', 'exec', 'enc.t0'],
  ['consumer: encodes the state (`snapshotFs`)', 'enc.t0', 'enc'],
  ['consumer: writes the request (JSON, base64, into the stream)', 'enc', 'tw'],
  ['worker process starting (a fresh worker: until it listens on stdin)', 'tw', 'ready'],
  [
    'queued + transferred to the worker (behind other lines on its stdin), until it read the newline',
    'ready',
    'in1',
  ],
  ['worker: joins + parses the line (`toString`, `JSON.parse`)', 'in1', 'parse'],
  ['worker: isolate + context', 'parse', 'ctx'],
  ['worker: bridge + compile + bundle boot', 'ctx', 'boot'],
  ['worker: decodes the base64 state', 'boot', 'restore.t0'],
  ['isolate: restore', 'restore.t0', 'restore'],
  ['isolate: the guest run', 'restore', 'runFile'],
  ['isolate: capture (copy out included)', 'runFile', 'snapshot'],
  ['worker: frames the state', 'snapshot', 'stateW'],
  [
    'queued + transferred to the consumer (behind other states on fd 3), until it read the exit frame',
    'stateW',
    'x',
  ],
  ['consumer: waits for its thread', 'x', 'dec.t0'],
  ['consumer: decodes the end state (`restoreFs`)', 'dec.t0', 'dec'],
  ['consumer: applies it, `exec` settles', 'dec', 'done'],
];
/** Spans also shown with the CPU of the thread they ran on. */
const CPU = {
  enc: 'tcpu',
  dec: 'tcpu',
  parse: 'tcpu',
  b64: 'tcpu',
  ctx: 'cpu',
  compile: 'cpu',
  boot: 'cpu',
  restore: 'cpu',
  runFile: 'cpu',
  snapshot: 'cpu',
};

const at = (rec, point) => {
  // A worker ready before the request's tail: no wait for it.
  if (point === 'ready')
    return rec.ready === undefined ? undefined : Math.max(rec.ready.t, rec.tw.t);
  const [ev, start] = point.split('.');
  const e = rec[ev];
  if (e === undefined) return undefined;
  return start === 't0' ? e.t0 : e.t;
};
const sortedOf = (xs) => [...xs].sort((a, b) => a - b);
const med = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const p95 = (xs) => sortedOf(xs)[Math.ceil(0.95 * xs.length) - 1];
const f = (x) => (x === undefined ? '' : x < 10 ? x.toFixed(1) : x.toFixed(0));

export function breakdown(consumerEvents, rx, dir) {
  const byK = new Map();
  const byCall = new Map();
  const execQ = [];
  const decQ = [];
  let lastEnc;
  const spawns = consumerEvents.filter((e) => e.ev === 'spawn');
  const retires = consumerEvents.filter((e) => e.ev === 'retire').length;
  const ready = new Map();
  for (const e of consumerEvents) {
    if (e.ev === 'exec') {
      byK.set(e.k, { exec: e, attempts: 0 });
      execQ.push(e.k);
    } else if (e.ev === 'enc') lastEnc = e;
    else if (e.ev === 'h') {
      const seen = byCall.get(e.call);
      if (seen !== undefined) {
        seen.attempts++;
        continue;
      }
      const rec = byK.get(execQ.shift());
      if (rec === undefined) continue;
      Object.assign(rec, { call: e.call, pid: e.pid, enc: lastEnc, h: e, attempts: 1 });
      byCall.set(e.call, rec);
    } else if (e.ev === 'done') {
      const rec = byK.get(e.k);
      if (rec !== undefined) rec.done = e;
    } else if (e.ev === 'dec') {
      const rec = byCall.get(decQ.shift());
      if (rec !== undefined) rec.dec = e;
    } else {
      const rec = byCall.get(e.call);
      if (rec === undefined) continue;
      rec[e.ev] = e;
      if (e.ev === 'x' && rec.s1 !== undefined) decQ.push(e.call);
    }
  }
  for (const name of readdirSync(dir).filter((n) => n.startsWith('worker-'))) {
    for (const line of readFileSync(`${dir}/${name}`, 'utf8').split('\n')) {
      if (line === '') continue;
      const e = JSON.parse(line);
      if (e.ev === 'ready') ready.set(e.p, e);
      const rec = byCall.get(e.call);
      if (rec === undefined || rec.pid !== e.p) continue;
      rec[e.ev] = e;
    }
  }
  const rows = [];
  const dropped = [];
  for (const rec of byK.values()) {
    if (rec.tw !== undefined) rec.ready = ready.get(rec.pid);
    const points = [];
    let bad;
    for (const [, from, to] of PHASES) {
      const a = at(rec, from);
      const b = at(rec, to);
      if (a === undefined || b === undefined) bad ??= `no ${a === undefined ? from : to}`;
      else if (b < a - 0.05) bad ??= `${to} before ${from}`;
      points.push(b - a);
    }
    if (rec.attempts !== 1) bad = `${rec.attempts} attempts`;
    if (bad !== undefined) {
      dropped.push(`call ${rec.call}: ${bad}`);
      continue;
    }
    const wall = rec.done.t - rec.exec.t;
    const cpu = Object.fromEntries(Object.entries(CPU).map(([ev, key]) => [ev, rec[ev]?.[key]]));
    rows.push({
      call: rec.call,
      wall,
      phases: points,
      cpu,
      isolateWall: {
        restore: rec.restore.wall,
        runFile: rec.runFile.wall,
        snapshot: rec.snapshot.wall,
        boot: rec.boot.wall,
      },
      jsonParse: rec.parse.t - rec.parse.t0,
      b64: rec.b64 === undefined ? undefined : rec.b64.t1 - rec.b64.t0,
      stateBytes: rec.s0?.bytes,
      stateTransfer: rec.s1.t - rec.stateW.t,
      requestFirstByte: rec.in0.t - rec.tw.t,
      buffered: rec.tw.buffered,
      poolRx: rx.get(rec.call),
      // Its worker was spawned after this `exec` was called: spawned for it.
      freshWorker: spawns.some((e) => e.pid === rec.pid && e.t0 >= rec.exec.t),
    });
  }
  writeFileSync(`${dir}/calls.json`, JSON.stringify(rows));
  if (rows.length === 0) return `no complete call (${dropped.join('; ')})`;
  const walls = rows.map((r) => r.wall);
  const sum = PHASES.reduce((s, _, i) => s + med(rows.map((r) => r.phases[i])), 0);
  const residual = Math.max(
    ...rows.map((r) => Math.abs(r.phases.reduce((s, x) => s + x, 0) - r.wall)),
  );
  const lines = PHASES.map(([label], i) => {
    const xs = rows.map((r) => r.phases[i]);
    return `| ${label} | ${f(med(xs))} | ${f(p95(xs))} | ${f(Math.max(...xs))} |`;
  });
  const cpuLine = Object.keys(CPU)
    .map((ev) => {
      const xs = rows.map((r) => r.cpu[ev]).filter((x) => x !== undefined);
      return xs.length === 0 ? '' : `${ev} ${f(med(xs))}`;
    })
    .join(', ');
  const iso = ['boot', 'restore', 'runFile', 'snapshot']
    .map((ev) => `${ev} ${f(med(rows.map((r) => r.isolateWall[ev])))}`)
    .join(', ');
  const extra = (key) => f(med(rows.map((r) => r[key]).filter((x) => x !== undefined)));
  return [
    '| phase | median ms | p95 | max |',
    '|---|---|---|---|',
    ...lines,
    `| **wall (exec called → settled)** | **${f(med(walls))}** | ${f(p95(walls))} | ${f(Math.max(...walls))} |`,
    '',
    `${rows.length} calls (${dropped.length} dropped${dropped.length ? `: ${dropped.join('; ')}` : ''}); Σ phase medians ${f(sum)} vs median wall ${f(med(walls))}; per call |Σ phases − wall| ≤ ${residual.toFixed(3)} ms`,
    `workers spawned during the rounds ${spawns.length} (spawn() ${f(med(spawns.map((e) => e.t - e.t0)) ?? 0)} ms), retire frames ${retires}, calls on a worker spawned for them ${rows.filter((r) => r.freshWorker).length}`,
    `CPU of the span's own thread, median ms: ${cpuLine}`,
    `isolate wall (isolated-vm wallTime), median ms: ${iso}`,
    `JSON.parse ${extra('jsonParse')}, base64 decode ${extra('b64')}, state ${extra('stateBytes')} B, state frame on the pipe ${extra('stateTransfer')}, request's first byte read after its tail write ${extra('requestFirstByte')}, stdin buffered at tail ${extra('buffered')} B, the pool's frame handling ${extra('poolRx')} ms`,
  ].join('\n');
}
