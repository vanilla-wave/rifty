// Throwaway: what a Chromium dedicated Worker offers to run code after the microtask checkpoint.
// From a promise job: every scheduling primitive the worker has, beside a 20-link await chain and a
// message from the page that was queued before (a task rifty does not own), a timer already due and a
// MessageChannel message posted before (rifty's immediates are such tasks). Then the cost of one hop
// per primitive (10 000 sequential hops). usage (from the repo root): node chromium-hook-probe.mjs [chromium executable]
import { createRequire } from 'node:module';
const { chromium } = createRequire(`${process.cwd()}/package.json`)('@playwright/test');
const browser = await chromium.launch(process.argv[2] ? { executablePath: process.argv[2] } : {});
const page = await browser.newPage();
await page.setContent('<p>probe</p>');
const result = await page.evaluate(async () => {
  const src = `
    const log = [];
    const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };
    onmessage = (e) => {
      if (e.data === 'go') return run();
      if (e.data === 'foreign') return log.push('foreign-msg');
    };
    function run() {
      postMessage('send-foreign');
      setTimeout(() => log.push('due-timer'), 0);
      const pre = new MessageChannel(); pre.port1.onmessage = () => log.push('pre-posted-MessageChannel'); pre.port2.postMessage(0);
      busy(30); // the page's message is queued now, the timer due, the port message queued
      Promise.resolve().then(() => {
        queueMicrotask(() => log.push('queueMicrotask'));
        Promise.resolve().then(() => log.push('then'));
        const mc = new MessageChannel(); mc.port1.onmessage = () => log.push('MessageChannel'); mc.port2.postMessage(0);
        setTimeout(() => log.push('setTimeout0'), 0);
        if (self.scheduler?.postTask) scheduler.postTask(() => log.push('postTask-user-blocking'), { priority: 'user-blocking' });
        if (self.scheduler?.yield) scheduler.yield().then(() => log.push('yield'));
        (async () => { for (let i = 0; i < 20; i++) await null; log.push('chain-end'); })();
      });
      setTimeout(() => setTimeout(() => postMessage({ log, ua: navigator.userAgent }), 50), 0);
    }
    onmessageerror = null;
    self.bench = async () => {};
  `;
  const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  const order = await new Promise((resolve) => {
    w.onmessage = (e) => {
      if (e.data === 'send-foreign') w.postMessage('foreign');
      else resolve(e.data);
    };
    w.postMessage('go');
  });
  const benchSrc = `
    const N = 10000;
    const hop = {
      MessageChannel: () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }),
      setTimeout0: () => new Promise((r) => setTimeout(r, 0)),
      postTask: self.scheduler?.postTask ? () => scheduler.postTask(() => {}, { priority: 'user-blocking' }) : null,
      microtask: () => Promise.resolve(),
    };
    const shared = new MessageChannel();
    let pending = null; shared.port1.onmessage = () => { const r = pending; pending = null; r(); };
    hop.MessageChannelShared = () => new Promise((r) => { pending = r; shared.port2.postMessage(0); });
    (async () => {
      const out = {};
      for (const [k, f] of Object.entries(hop)) {
        if (!f) continue;
        const n = k === 'setTimeout0' ? 1000 : N;
        const t = performance.now();
        for (let i = 0; i < n; i++) await f();
        out[k] = ((performance.now() - t) * 1000 / n).toFixed(2) + ' us/hop';
      }
      postMessage(out);
    })();
  `;
  const b = new Worker(URL.createObjectURL(new Blob([benchSrc], { type: 'text/javascript' })));
  const cost = await new Promise((resolve) => {
    b.onmessage = (e) => resolve(e.data);
  });
  // When a worker learns of an unhandled rejection: the event is the only signal JS gets.
  const rejSrc = `
    const log = [];
    onunhandledrejection = (e) => { e.preventDefault(); log.push('unhandledrejection'); };
    const mc = new MessageChannel(); mc.port1.onmessage = () => log.push('MessageChannel-before'); mc.port2.postMessage(0);
    Promise.reject(new Error('x'));
    Promise.resolve().then(() => log.push('microtask'));
    scheduler.postTask(() => log.push('postTask-user-blocking'), { priority: 'user-blocking' });
    setTimeout(() => postMessage(log), 50);
  `;
  const r = new Worker(URL.createObjectURL(new Blob([rejSrc], { type: 'text/javascript' })));
  const rejection = await new Promise((resolve) => {
    r.onmessage = (e) => resolve(e.data);
  });
  return { order, rejection, cost };
});
console.log(JSON.stringify(result, null, 1));
await browser.close();
