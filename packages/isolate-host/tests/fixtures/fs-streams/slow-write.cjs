// Preload (`--require`): every `fs.write` completion reaches its callback `SLOW_WRITE_MS` later — a
// thread-pool write finished late, as on a loaded machine (the OS's moment, supplied; the write runs as ever).
const fs = require('node:fs');
const ms = Number(process.env.SLOW_WRITE_MS);
if (!(ms > 0)) throw new Error('slow-write: SLOW_WRITE_MS=<ms> required');
const write = fs.write;
fs.write = function (...args) {
  const cb = args.pop();
  return write.call(this, ...args, (...r) => setTimeout(() => cb(...r), ms));
};
