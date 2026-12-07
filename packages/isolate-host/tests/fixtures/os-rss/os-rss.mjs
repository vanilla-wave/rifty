// Preload (`--import <this>`) for a real worker spawned with a socket at fd 4 (`Wire({ os: true })`):
// the OS boundary of its RSS. Every `process.memoryUsage.rss()` the worker takes goes out as
// `rss <bytes>`: what it read. A line `<MiB>` in adds that much to every later read (what a run
// left resident, as the OS would show it); a line `=<bytes>` makes every later read exactly that (a
// read at a documented value), until the next line. Each answered `supplied <line>`. Nothing else
// of the worker changes.
import { Socket } from 'node:net';

const OS_FD = 4;
const os = new Socket({ fd: OS_FD, readable: true, writable: true });
os.unref();
os.on('error', () => {});
let extra = 0;
let exact;
let line = '';
os.setEncoding('utf8').on('data', (chunk) => {
  line += chunk;
  for (let nl = line.indexOf('\n'); nl >= 0; nl = line.indexOf('\n')) {
    const text = line.slice(0, nl);
    line = line.slice(nl + 1);
    exact = text.startsWith('=') ? Number(text.slice(1)) : undefined;
    if (exact === undefined) extra = Number(text) * 2 ** 20;
    os.write(`supplied ${text}\n`);
  }
});
// A watchdog sample (SIGUSR2, `watchdog-clock/manual.mjs`) goes out as `sample` before its read: this
// listener, added at preload, runs before the watchdog's.
process.on('SIGUSR2', () => os.write('sample\n'));
const rss = process.memoryUsage.rss;
process.memoryUsage.rss = () => {
  const read = exact ?? rss() + extra;
  os.write(`rss ${read}\n`);
  return read;
};
