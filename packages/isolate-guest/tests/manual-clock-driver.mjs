/**
 * Embedder with a manual clock (ADR-0529 hold in the guest): the built `dist/guest.js` in real
 * isolated-vm; a timer the guest arms fires at the next round, whatever its delay, so only a
 * keepalive ref — never a delay — keeps a run alive. One JSON line per code on stdout.
 *
 *   node --no-node-snapshot manual-clock-driver.mjs <isolated-vm dir> < codes.json
 *
 * Per code: `{ stdout, exitCode, fires, firesAfterLastLine }` — `fires`: timer deliveries in
 * the run; `firesAfterLastLine`: those after the guest's last stdout write.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { exitStatus } from '../dist/index.js';

const ivm = createRequire(import.meta.url)(join(process.argv[2], 'isolated-vm.js'));
const bundle = readFileSync(new URL('../dist/guest.js', import.meta.url), 'utf8');
const codes = JSON.parse(readFileSync(0, 'utf8'));
const turn = () => new Promise((resolve) => setImmediate(resolve));

async function run(code) {
  const armed = new Set();
  let stdout = '';
  let fires = 0;
  let firesAtLastLine = 0;
  let clock = 0;
  const functions = {
    write: (fd, bytes) => {
      if (fd !== 1) return;
      stdout += Buffer.from(bytes).toString('utf8');
      firesAtLastLine = fires;
    },
    timerStart: (id) => armed.add(id),
    timerClear: (id) => armed.delete(id),
    now: () => clock,
    random: (n) => new Uint8Array(randomBytes(n)),
  };
  const isolate = new ivm.Isolate({ memoryLimit: 256 });
  const context = await isolate.createContext();
  const names = Object.keys(functions);
  await context.evalClosure(
    `globalThis.__riftyIsolateHost = { timeOrigin: 0, ${names.map((n, i) => `${n}: $${i}`).join(', ')} };`,
    names.map((n) => new ivm.Callback(functions[n])),
  );
  await (await isolate.compileScript(bundle, { filename: 'rifty-isolate-guest.js' })).run(context);
  const entry = await context.global.get('__riftyGuest', { reference: true });
  const fire = await entry.get('fire', { reference: true });
  const start = await entry.get('run', { reference: true });
  let status;
  let done = false;
  start
    .apply(undefined, [code], { arguments: { copy: true }, result: { promise: true, copy: true } })
    .then((s) => {
      status = s;
      done = true;
    });
  // Each round: every armed timer expires now; between rounds the isolate's own tasks run.
  while (!done) {
    await turn();
    const due = [...armed];
    armed.clear();
    clock += 1;
    for (const id of due) {
      if (done) break;
      fires += 1;
      await fire.apply(undefined, [id]);
    }
  }
  isolate.dispose();
  return {
    stdout,
    exitCode: exitStatus(status),
    fires,
    firesAfterLastLine: fires - firesAtLastLine,
  };
}

for (const code of codes) process.stdout.write(`${JSON.stringify(await run(code))}\n`);
