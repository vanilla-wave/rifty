// usage (from the repo root): node docs/backlog/runtime-js/reference/realm-stack-hook-engine-probe/run.mjs <chromium-108 executable> [probe.js | header-routes.js]
// Prints one JSON row for this Node (reference: Node's own callback, not bare V8), then one per
// browser (the given binary, then Playwright's own Chromium): page and worker.
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { chromium } from '@playwright/test';
const code = readFileSync(new URL(`./${process.argv[3] ?? 'probe.js'}`, import.meta.url), 'utf8')
  .trim()
  .replace(/;$/u, '');
console.log(JSON.stringify({ version: `node ${process.version}`, page: runInThisContext(code) }));
for (const executablePath of [process.argv[2], undefined]) {
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const page = await browser.newPage();
  const pageRow = await page.evaluate(code);
  const workerRow = await page.evaluate(async (src) => {
    const url = URL.createObjectURL(new Blob([`postMessage(${src})`], { type: 'text/javascript' }));
    return await new Promise((resolve) => {
      const w = new Worker(url);
      w.onmessage = (m) => resolve(m.data);
      w.onerror = (e) => resolve(`worker error ${e.message}`);
    });
  }, code);
  console.log(JSON.stringify({ version: browser.version(), page: pageRow, worker: workerRow }));
  await browser.close();
}
