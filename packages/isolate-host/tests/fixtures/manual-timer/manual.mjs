// Preload (`--import <this>?ms=D&tick=T&log=<file>`) for a real process — a worker, through a wrapper
// of `process.execPath`: every `setTimeout` of exactly D ms is held until SIGWINCH, which runs each
// one held, in arm order, then logs `fired <n>`. Each arm logs `armed`, each clear of a held one
// `cleared`: a test reads how many it expected. A `setInterval` of exactly T ms (T > 0) runs as the
// real one and logs `tick` after each run. Every other timer is the real one.
import { appendFileSync } from 'node:fs';

const q = new URL(import.meta.url).searchParams;
const ms = Number(q.get('ms'));
const tick = Number(q.get('tick') ?? 0);
const log = q.get('log');
if (!(ms > 0) || !log) throw new Error('manual-timer: ?ms=<delay>&log=<file> required');
const note = (line) => appendFileSync(log, `${line}\n`);

const setTimeout = globalThis.setTimeout;
const clearTimeout = globalThis.clearTimeout;
const held = new Map();
globalThis.setTimeout = (fn, delay, ...args) => {
  if (delay !== ms) return setTimeout(fn, delay, ...args);
  // A real handle (`unref`, `hasRef`, a clear by it) that never fires on its own.
  const handle = setTimeout(() => {}, 2 ** 30);
  held.set(handle, () => fn(...args));
  note('armed');
  return handle;
};
globalThis.clearTimeout = (handle) => {
  if (held.delete(handle)) note('cleared');
  return clearTimeout(handle);
};
const setInterval = globalThis.setInterval;
globalThis.setInterval = (fn, delay, ...args) =>
  tick > 0 && delay === tick
    ? setInterval(
        (...a) => {
          fn(...a);
          note('tick');
        },
        delay,
        ...args,
      )
    : setInterval(fn, delay, ...args);
process.on('SIGWINCH', () => {
  const due = [...held];
  held.clear();
  for (const [handle, run] of due) {
    clearTimeout(handle);
    run();
  }
  // After they ran: a reader of this line reads a state they made.
  note(`fired ${due.length}`);
});
