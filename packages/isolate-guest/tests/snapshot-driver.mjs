/**
 * Test embedder for the snapshot seam (ADR-0567 §6, §8): the README wiring
 * (ADR-0558) over the built `dist/guest.js` in real isolated-vm, driven by JSON
 * steps on stdin, one JSON result line per step on stdout.
 *
 *   node --no-node-snapshot snapshot-driver.mjs <isolated-vm dir> < steps.json
 *
 * Steps: {op:'isolate', memoryLimit?} · {op:'run', code, wait?: false, holdRejections?: true} ·
 * {op:'settle'} (await a run started with `wait: false`) ·
 * {op:'restoreLayered', pack, bytes (base64), options} · {op:'snapshot', options} · {op:'restore', bytes (base64) | file, options}.
 * A restore `file` is read here (large blobs stay off the step JSON).
 * `holdRejections`: isolated-vm's rejection reports wait until `run` settled, then reach
 * `rejection` before `status` is asked — a report that arrives after the drain's end.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as exported from '../dist/index.js';

const { NATURAL_EXIT, UNCOPYABLE_REJECTION, createHostBridge, exitStatus } = exported;

const ivm = createRequire(import.meta.url)(join(process.argv[2], 'isolated-vm.js'));
const bundle = readFileSync(new URL('../dist/guest.js', import.meta.url), 'utf8');
const steps = JSON.parse(readFileSync(0, 'utf8'));

let current = null;

async function fresh(memoryLimit = 128) {
  if (current) {
    current.close();
    if (!current.isolate.isDisposed) current.isolate.dispose();
  }
  const out = { 1: [], 2: [] };
  let guest;
  // The README's turns: one call at a time, then its ticks and the rejections reported.
  const reported = [];
  let queued = false;
  let turns = Promise.resolve();
  const turn = (call) => {
    const next = turns.then(async () => {
      const value = await call();
      for (;;) {
        while (queued) {
          queued = false;
          await guest.ticks.apply(undefined, []);
        }
        if (reported.length === 0) return value;
        const reasons = reported.splice(0).map((reason) => {
          try {
            new ivm.ExternalCopy(reason).release();
            return reason;
          } catch {
            return UNCOPYABLE_REJECTION;
          }
        });
        await guest.rejection.apply(undefined, [reasons], { arguments: { copy: true } });
      }
    });
    turns = next.catch(() => {});
    return next;
  };
  const { functions, timeOrigin, close } = createHostBridge({
    write: (fd, bytes) => out[fd].push(Buffer.from(bytes)),
    fire: (id) => turn(() => guest.fire.apply(undefined, [id])),
    ticksQueued: () => {
      queued = true;
      turn(async () => {}).catch(() => {});
    },
  });
  const isolate = new ivm.Isolate({
    memoryLimit,
    onUnhandledRejection: (reason) => {
      if (current.held) current.held.push(reason);
      else deliver(reason);
    },
  });
  const context = await isolate.createContext();
  const names = Object.keys(functions);
  await context.evalClosure(
    `globalThis.__riftyIsolateHost = { timeOrigin: ${timeOrigin}, ${names.map((n, i) => `${n}: $${i}`).join(', ')} };`,
    names.map(
      (n) => new ivm.Callback(functions[n], n === 'ticksQueued' ? { ignored: true } : undefined),
    ),
  );
  await (await isolate.compileScript(bundle, { filename: 'rifty-isolate-guest.js' })).run(context);
  const entry = await context.global.get('__riftyGuest', { reference: true });
  guest = {};
  for (const name of [
    'run',
    'ended',
    'ticks',
    'status',
    'fire',
    'rejection',
    'snapshot',
    'restore',
    'restoreLayered',
  ])
    guest[name] = await entry.get(name, { reference: true });
  await context.global.delete('__riftyGuest');
  current = { isolate, out, guest, close, reported, turn };
}

const failure = (error) => ({ error: String(error?.message ?? error) });

function deliver(reason) {
  current.reported.push(reason);
  current.turn(async () => {}).catch(() => {});
}

for (const step of steps) {
  let result;
  try {
    if (step.op === 'isolate') {
      await fresh(step.memoryLimit);
      result = { ok: true };
    } else if (step.op === 'run' || step.op === 'settle') {
      if (step.op === 'run') {
        current.out[1] = [];
        current.out[2] = [];
        current.held = step.holdRejections ? [] : null;
        // Called now, not when the turn starts: a later step's call (a `restore`) queues behind it.
        const started = current.guest.run.apply(undefined, [step.code], {
          arguments: { copy: true },
        });
        current.pending = current
          .turn(() => started)
          .then(() =>
            current.guest.ended.apply(undefined, [], { result: { promise: true, copy: true } }),
          );
      }
      if (step.op === 'run' && step.wait === false) result = { ok: true };
      else {
        let status = await current.pending;
        const settled = status;
        const held = current.held ?? [];
        current.held = null;
        for (const reason of held) deliver(reason);
        while (status === NATURAL_EXIT)
          status = await current.turn(() =>
            current.guest.status.apply(undefined, [], { result: { copy: true } }),
          );
        const text = (fd) => Buffer.concat(current.out[fd]).toString('utf8');
        result = { stdout: text(1), stderr: text(2), exitCode: exitStatus(status) };
        if (step.holdRejections) result.held = { count: held.length, settled };
      }
    } else if (step.op === 'snapshot') {
      const started = performance.now();
      const bytes = await current.guest.snapshot.apply(undefined, [step.options], {
        arguments: { copy: true },
        result: { copy: true },
      });
      result = {
        ms: performance.now() - started,
        type: Object.prototype.toString.call(bytes),
        exact: bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.byteLength,
        bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
      };
    } else if (step.op === 'restore') {
      const bytes = new Uint8Array(
        step.file === undefined ? Buffer.from(step.bytes, 'base64') : readFileSync(step.file),
      );
      const started = performance.now();
      await current.guest.restore.apply(undefined, [bytes, step.options], {
        arguments: { copy: true },
      });
      result = { ok: true, ms: performance.now() - started };
    } else if (step.op === 'restoreLayered') {
      const copy = (text) =>
        new ivm.ExternalCopy(new Uint8Array(Buffer.from(text, 'base64'))).copyInto();
      await current.guest.restoreLayered.apply(undefined, [
        new ivm.ExternalCopy(new Uint8Array(Buffer.from(step.pack, 'base64')).buffer).copyInto(),
        copy(step.bytes),
        new ivm.ExternalCopy(step.options).copyInto(),
      ]);
      result = { ok: true };
    } else throw new Error(`unknown step ${step.op}`);
  } catch (error) {
    result = failure(error);
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
if (current) {
  current.close();
  if (!current.isolate.isDisposed) current.isolate.dispose();
}
