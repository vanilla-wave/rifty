// Can rifty's own turns be fenced behind the unhandledrejection task? Fresh Worker per trial.
import { createRequire } from 'node:module';
const { chromium } = createRequire(`${process.cwd()}/package.json`)('@playwright/test');
const browser = await chromium.launch(process.argv[2] ? { executablePath: process.argv[2] } : {});
const page = await browser.newPage();
await page.setContent('<p>probe</p>');
const N = Number(process.argv[3] || 20);
const FENCES = (process.argv[4] || 'mc,ptuv,ptbg,st0').split(',');
const res = await page.evaluate(
  async ([N, FENCES]) => {
    const common = `
    const log = [];
    onunhandledrejection = (e) => { e.preventDefault(); log.push('ur:' + e.reason); };
    const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };
    const fences = {
      mc: (f) => { const c = new MessageChannel(); c.port1.onmessage = f; c.port2.postMessage(0); },
      ptuv: (f) => scheduler.postTask(f, { priority: 'user-visible' }),
      ptbg: (f) => scheduler.postTask(f, { priority: 'background' }),
      st0: (f) => setTimeout(f, 0),
    };
    const fence = fences[FENCE];
    // rifty's immediate: a MessageChannel message; its callback runs behind a fence
    const imm = (name, cb) => { const c = new MessageChannel(); c.port1.onmessage = () => { log.push(name + '-msg'); fence(() => { log.push(name + '-cb'); cb && cb(); }); }; c.port2.postMessage(0); };
    setTimeout(() => postMessage(log.join(',')), 200);
  `;
    const cases = {
      // imm queued before the rejection in the same main turn
      mainReject: `imm('imm'); Promise.reject('x'); Promise.resolve().then(() => log('p'));`,
      // rejection inside an immediate's callback; a second immediate queued earlier
      immReject: `imm('A', () => { Promise.reject('y'); }); imm('B');`,
      // a due timer + foreign page message beside
      mainRejectBusy: `postMessage('send-foreign'); onmessage = () => log.push('foreign'); imm('imm'); Promise.reject('x'); busy(20);`,
      // tick drain hop (user-blocking) after checkpoint posts the fence
      // serial driver: each turn, then a user-blocking hop (after the checkpoint) posts the next turn behind a fence
      immSerial: `const turns = [() => { log('A'); Promise.reject('y'); }, () => log('B'), () => log('C')];
      const run = () => { const t = turns.shift(); if (!t) return; t(); scheduler.postTask(() => fence(run), { priority: 'user-blocking' }); };
      const due = setTimeout(() => log('due-timer'), 0); busy(5); fence(run);`,
      gateHop: `imm('imm'); Promise.reject('x'); Promise.resolve().then(() => scheduler.postTask(() => { log.push('ub'); fence(() => log.push('ub-fence')); }, { priority: 'user-blocking' }));`,
    };
    const out = {};
    for (const FENCE of FENCES) {
      for (const [k, body] of Object.entries(cases)) {
        const counts = {};
        for (let i = 0; i < N; i++) {
          const src = `const FENCE='${FENCE}';${common}${body.replaceAll('log(', 'log.push(')}`;
          const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
          const line = await new Promise((r) => {
            w.onmessage = (e) => {
              if (e.data === 'send-foreign') w.postMessage('f');
              else r(e.data);
            };
          });
          w.terminate();
          counts[line] = (counts[line] || 0) + 1;
        }
        out[`${FENCE} ${k}`] = counts;
      }
    }
    return { ua: navigator.userAgent, out };
  },
  [N, FENCES],
);
console.log(JSON.stringify(res, null, 1));
await browser.close();
