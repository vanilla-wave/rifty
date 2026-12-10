// Preload (`--import <this>?extraMiB=E&…&log=<file>`) for a real worker (with `watchdog-clock/manual.mjs`
// before it): its RSS reads as isolated-vm and the OS would show them in two cases.
// `from=dispose&holdMs=H`: a disposed isolate freed H ms after `dispose()` returned — every read in that
// window E MiB higher (`holdMs=forever`: never freed). `from=signal`: on SIGUSR1 the next read is E MiB
// higher and the watchdog samples once (as on SIGUSR2). `from=start&holdMs=forever`: every read E MiB
// higher, however its isolates end (a heap limit's too). `log`: one line per read, ms since the last `dispose()`.
import { appendFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';

const q = new URL(import.meta.url).searchParams;
const extra = Number(q.get('extraMiB') ?? 0) * 2 ** 20;
const hold =
  q.get('holdMs') === 'forever' ? Number.POSITIVE_INFINITY : Number(q.get('holdMs') ?? 0);
const log = q.get('log');
let since = q.get('from') === 'start' ? performance.now() : undefined;
let disposedAt;

// isolated-vm is frozen: the worker's `import ivm from 'isolated-vm'` gets a view of it whose
// isolates note when they are disposed.
const ivm = createRequire(import.meta.url)('isolated-vm');
const view = Object.create(ivm, {
  Isolate: { value: Isolate },
});
function Isolate(options) {
  const isolate = new ivm.Isolate(options);
  // Frozen too: a proxy whose `dispose` notes the time, every other member the isolate's own.
  return new Proxy(isolate, {
    get(target, key) {
      if (key === 'dispose')
        return () => {
          disposedAt = performance.now();
          if (q.get('from') === 'dispose') since = disposedAt;
          return target.dispose();
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
Object.setPrototypeOf(Isolate, ivm.Isolate);
globalThis.__lateFreeIvm = view;
const VIEW = 'late-free:isolated-vm';
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'isolated-vm' && context.parentURL?.endsWith('/dist/child.js')
      ? { url: VIEW, shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url === VIEW
      ? { format: 'module', source: 'export default globalThis.__lateFreeIvm;', shortCircuit: true }
      : next(url, context),
});

let high = 0;
if (q.get('from') === 'signal')
  process.on('SIGUSR1', () => {
    high = 1;
    process.emit('SIGUSR2');
  });
const rss = process.memoryUsage.rss;
process.memoryUsage.rss = () => {
  const now = performance.now();
  if (log && disposedAt !== undefined) appendFileSync(log, `${(now - disposedAt).toFixed(2)}\n`);
  if (high > 0) {
    high--;
    return rss() + extra;
  }
  return rss() + (since !== undefined && now - since < hold ? extra : 0);
};
