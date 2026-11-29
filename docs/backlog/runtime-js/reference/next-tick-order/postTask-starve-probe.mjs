// From the fresh review (2026-11-29). usage (repo root): node postTask-starve-probe.mjs [chrome]
// Does a chain of user-blocking postTask hops ever let an already-queued normal task (due timer,
// port message, page message) run before the chain ends? Node: a tick chain runs before any next turn.
import { createRequire } from 'node:module';
const { chromium } = createRequire(`${process.cwd()}/package.json`)('@playwright/test');
const browser = await chromium.launch(process.argv[2] ? { executablePath: process.argv[2] } : {});
const page = await browser.newPage();
await page.setContent('<p>probe</p>');
const res = await page.evaluate(async () => {
  const src = `
    const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };
    onmessage = (e) => { if (e.data[0] === 'go') run(e.data[1]); else seen.push('page@' + i); };
    let i = 0; const seen = [];
    function run(N) {
      postMessage('send-foreign');
      setTimeout(() => seen.push('timer@' + i), 0);
      const c = new MessageChannel(); c.port1.onmessage = () => seen.push('port@' + i); c.port2.postMessage(0);
      busy(20);
      const t0 = performance.now();
      const hop = () => { if (++i >= N) { const ms = performance.now() - t0; setTimeout(() => postMessage({ N, ms: ms.toFixed(1), seen: seen.join(' ') }), 30); return; }
        Promise.resolve().then(() => scheduler.postTask(hop, { priority: 'user-blocking' })); };
      scheduler.postTask(hop, { priority: 'user-blocking' });
    }
  `;
  const out = [];
  for (const N of [100, 10000, 100000]) {
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    out.push(
      await new Promise((r) => {
        w.onmessage = (e) => {
          if (e.data === 'send-foreign') w.postMessage(['f']);
          else r(e.data);
        };
        w.postMessage(['go', N]);
      }),
    );
    w.terminate();
  }
  return { ua: navigator.userAgent.match(/Chrome\/[\d.]+/)[0], out };
});
console.log(JSON.stringify(res));
await browser.close();
