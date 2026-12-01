// Enumerators of a Uint8Array with one string and one symbol extra, ms a call (3 runs).
//   node probe.mjs node
//   node probe.mjs isolate <dir that resolves isolated-vm>        (plus the memory limits, 256 MiB)
//   node probe.mjs browser <dir that resolves playwright-core> [chromium|firefox] [executable]
// Chromium 108.0.5359.29: cdn.playwright.dev/builds/chromium/1033/chromium-linux.zip with playwright-core 1.28.0.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const body = `(N) => {
  const cases = {
    'Object.keys': (t) => Object.keys(t).length,
    'Object.getOwnPropertyNames': (t) => Object.getOwnPropertyNames(t).length,
    'Reflect.ownKeys': (t) => Reflect.ownKeys(t).length,
    'Object.getOwnPropertySymbols': (t) => Object.getOwnPropertySymbols(t).length,
    'for-in': (t) => { let n = 0; for (const k in t) n += 1; return n; },
    'for-in, break at the first key': (t) => { for (const k in t) return k; },
    'for-in over Object.create(t), break': (t) => { for (const k in Object.create(t)) return k; },
    'Object.entries': (t) => Object.entries(t).length,
    'Object.values (presence)': (t) => Object.values(t).length - N,
    'spread': (t) => 'foo' in { ...t },
    'rest': (t) => { const { length, ...r } = t; return 'foo' in r; },
    'Object.assign([], t)': (t) => { const a = Object.assign([], t); a.length = 0; return Reflect.ownKeys(a).length; },
    'Object.assign(Uint8Array(0), t)': (t) => Reflect.ownKeys(Object.assign(new Uint8Array(0), t)).length,
    'Object.defineProperties': (t) => { try { Object.defineProperties({}, t); } catch (e) { return e.message; } },
    'Object.getOwnPropertyDescriptors': (t) => 'foo' in Object.getOwnPropertyDescriptors(t),
    'Proxy, no trap': (t) => Object.keys(new Proxy(t, {})).length,
    'Proxy, ownKeys trap': (t) => { try { return Object.keys(new Proxy(t, { ownKeys: () => ['foo'] })).length; } catch (e) { return e.message; } },
    'JSON.stringify': (t) => JSON.stringify(t).length,
    'structuredClone': (t) => 'foo' in structuredClone(t),
    'Object.seal': (t) => { try { Object.seal(t); } catch (e) { return e.message; } },
  };
  const now = typeof performance === 'object' ? () => performance.now() : () => Date.now();
  const out = [];
  for (const name of Object.keys(cases)) {
    if (name === 'structuredClone' && typeof structuredClone !== 'function') continue;
    const ms = [];
    let v;
    for (let i = 0; i < 3; i += 1) {
      const t = new Uint8Array(N);
      t.foo = 1;
      t[Symbol('s')] = 2;
      const s = now();
      try { v = cases[name](t); } catch (e) { v = e.message; }
      ms.push((now() - s).toFixed(2));
    }
    out.push(name.padEnd(38) + ms.join(' / ').padEnd(30) + v);
  }
  return out.join('\\n');
}`;
const SIZES = [2 ** 16, 2 ** 20];
const [, , host, dir = '.', engine = 'chromium', executablePath] = process.argv;
const require = createRequire(resolve(dir, 'x.js'));
if (host === 'node') {
  for (const n of SIZES)
    console.log(`${process.version} N=${n}\n${new Function(`return (${body})(${n})`)()}`);
} else if (host === 'isolate') {
  const ivm = require('isolated-vm');
  const run = (code) => {
    const isolate = new ivm.Isolate({ memoryLimit: 256 });
    try {
      return isolate.createContextSync().evalSync(code);
    } catch (e) {
      return e.message;
    } finally {
      if (!isolate.isDisposed) isolate.dispose();
    }
  };
  for (const n of SIZES) console.log(`isolate N=${n}\n${run(`(${body})(${n})`)}`);
  // (Object.keys of 2^27 spins at the memory limit instead of ending.)
  for (const [f, sizes] of [
    ['Object.keys', [22, 23]],
    ['Object.values', [24, 25, 26]],
    ['Object.getOwnPropertySymbols', [27]],
  ])
    for (const bits of sizes)
      console.log(
        `isolate ${f} 2^${bits}:`,
        run(
          `const t = new Uint8Array(2 ** ${bits}); const s = Date.now(); ${f}(t).length; Date.now() - s`,
        ),
      );
} else if (host === 'browser') {
  const browser = await require('playwright-core')[engine].launch({ executablePath });
  for (const n of SIZES) {
    const page = await browser.newPage();
    console.log(`${engine} ${browser.version()} N=${n}\n${await page.evaluate(`(${body})(${n})`)}`);
    await page.close();
  }
  await browser.close();
} else console.log('usage: see the header');
