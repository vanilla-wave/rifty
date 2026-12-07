/**
 * A worker never runs V8's wasm code GC (`backlog/distribution/isolate-host-worker-deadlock-isolate-teardown`):
 * its `TriggerGC` posts a task to every isolate of the process from the thread that published the
 * code, holding the WasmEngine's lock; through isolated-vm 7.0.2's task runner that thread can become
 * the last owner of a disposed isolate, whose teardown takes the same lock — the worker deadlocks,
 * and every call on it ends `timeout`. Traced, not raced: `--stress-wasm-code-gc` triggers that GC on
 * any dead code, `--wasm-tiering-budget=1` makes a guest's first wasm call tier up, which leaves its
 * Liftoff code dead. Control: the same module and loop (compiled synchronously) in a bare isolated-vm
 * process triggers it; without it the worker row could pass on a V8 that never triggers.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { KIND } from '../src/protocol.ts';
import { Wire } from './wire.ts';

// (module (func (export "f") (param i32) (result i32) local.get 0 i32.const 1 i32.add))
const MODULE = [
  0, 97, 115, 109, 1, 0, 0, 0, 1, 6, 1, 96, 1, 127, 1, 127, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10,
  9, 1, 7, 0, 32, 0, 65, 1, 106, 11,
];
const GUEST = `WebAssembly.instantiate(new Uint8Array(${JSON.stringify(MODULE)})).then(({ instance }) => {
  let s = 0;
  for (let i = 0; i < 1e5; i++) s = instance.exports.f(s);
  console.log(s);
});`;
const SYNC = `const { exports } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(${JSON.stringify(MODULE)})));
let s = 0;
for (let i = 0; i < 1e5; i++) s = exports.f(s);
log(s);`;
const FLAGS = [
  '--trace-wasm-compilation-times',
  '--trace-wasm-code-gc',
  '--stress-wasm-code-gc',
  '--wasm-tiering-budget=1',
];
const TIERED = 'using TurboFan';
const CODE_GC = '[wasm-gc] Triggering GC';

describe('wasm code GC in an isolate host', () => {
  it('control: the guest program tiers up and triggers it in a bare isolated-vm process', async () => {
    const ivm = createRequire(import.meta.url).resolve('isolated-vm');
    const driver = `const ivm = require(${JSON.stringify(ivm)});
const isolate = new ivm.Isolate({ memoryLimit: 64 });
const context = isolate.createContextSync();
context.global.setSync('log', new ivm.Callback(() => {}));
// Compiled synchronously: isolated-vm wakes no idle isolate for an async compile's task. Then the
// isolate goes, as at the end of a worker's run.
context.evalSync(${JSON.stringify(SYNC)});
isolate.dispose();
setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['--no-node-snapshot', ...FLAGS, '-e', driver], {
      env: {},
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    try {
      await new Promise<void>((resolve) => {
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          out += chunk;
          if (out.includes(CODE_GC)) resolve();
        });
        child.on('close', () => resolve());
      });
    } finally {
      child.kill('SIGKILL');
    }
    expect([out.includes(TIERED), out.includes(CODE_GC)]).toEqual([true, true]);
  }, 30_000);

  it('a worker: the same program tiers up, no wasm code GC runs', async () => {
    const wire = new Wire(FLAGS, { stdout: true });
    try {
      wire.run(1, GUEST, 64);
      await wire.until(KIND.exit, 1);
      await wire.printed(TIERED);
      await wire.left(1);
      // Its stdin ends: the worker kills itself (SIGKILL). Known limit: V8 traces go through libc's
      // stdout, block-buffered on a pipe, so a trace line still in that buffer is lost — the absence
      // below covers what was flushed (the flag removed: red 5/5, its trace volume flushes it).
      wire.child.stdin?.end();
      await wire.ended();
    } finally {
      wire.child.kill('SIGKILL');
    }
    expect(wire.trace()).toEqual(['output:1=100000\n', 'exit:1=0', 'gone:1']);
    expect([wire.stdout.includes(TIERED), wire.stdout.includes('[wasm-gc]')]).toEqual([
      true,
      false,
    ]);
  }, 30_000);
});
