// Preload (`--import`) for a real worker: its 25 ms watchdog runs only on SIGUSR2, once per signal,
// so a test decides which states the watchdog sees (pool-admission.test.ts).
const interval = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...args) => {
  if (ms !== 25) return interval(fn, ms, ...args);
  process.on('SIGUSR2', () => fn(...args));
  return interval(() => {}, 2 ** 30);
};
