// Preload (`--import <this>?ms=D&tick=T&log=<file>`) for a real process — a worker, through a wrapper
// of `process.execPath` — or `import()`ed by the consumer before its first call: every `setTimeout`
// of exactly D ms is held until SIGWINCH, which runs each one held, in arm order, then logs
// `fired <n>`. With `&watch=1` it is the real one instead, and logs `ran` after it ran. Each arm logs
// `armed`, each clear of one not yet run `cleared`: a test reads how many it expected. A
// `setInterval` of exactly T ms (T > 0) runs as the real one and logs `tick` after each run. Every
// other timer is the real one.
import { appendFileSync } from 'node:fs';

const q = new URL(import.meta.url).searchParams;
const ms = Number(q.get('ms'));
const tick = Number(q.get('tick') ?? 0);
const watch = q.get('watch') === '1';
const log = q.get('log');
if (!(ms > 0) || !log) throw new Error('manual-timer: ?ms=<delay>&log=<file> required');
const note = (line) => appendFileSync(log, `${line}\n`);

const setTimeout = globalThis.setTimeout;
const clearTimeout = globalThis.clearTimeout;
/** Armed, not yet run: what each runs (held), or nothing (watched: the real timer runs it). */
const pending = new Map();
globalThis.setTimeout = (fn, delay, ...args) => {
  if (delay !== ms) return setTimeout(fn, delay, ...args);
  note('armed');
  if (watch) {
    const handle = setTimeout(() => {
      pending.delete(handle);
      fn(...args);
      note('ran');
    }, delay);
    pending.set(handle, undefined);
    return handle;
  }
  // A real handle (`unref`, `hasRef`, a clear by it) that never fires on its own.
  const handle = setTimeout(() => {}, 2 ** 30);
  pending.set(handle, () => fn(...args));
  return handle;
};
globalThis.clearTimeout = (handle) => {
  if (pending.delete(handle)) note('cleared');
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
  const due = watch ? [] : [...pending];
  for (const [handle] of due) pending.delete(handle);
  for (const [handle, run] of due) {
    clearTimeout(handle);
    run();
  }
  // After they ran: a reader of this line reads a state they made.
  note(`fired ${due.length}`);
});
