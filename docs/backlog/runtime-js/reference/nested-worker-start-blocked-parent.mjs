// exp: does a nested Worker start (run its top level / get the parent's first postMessage) while the parent blocks in Atomics.wait?
import http from 'node:http';
import { chromium } from '@playwright/test';
const BLOCK_MS = 3000;
const page = `<!doctype html><script type=module>
const t0 = performance.now(); const log = []; window.__log = log;
new BroadcastChannel('x').onmessage = (e) => log.push([Math.round(performance.now() - t0), e.data]);
new Worker('/parent.js', { type: 'module' });
</script>`;
const parent = `const bc = new BroadcastChannel('x');
const w = new Worker('/child.js', { type: 'module' });
w.postMessage('hello');
bc.postMessage('parent: blocking');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${BLOCK_MS});
bc.postMessage('parent: unblocked');`;
const child = `const bc = new BroadcastChannel('x'); bc.postMessage('child: top level');
onmessage = (e) => bc.postMessage('child: got ' + e.data);`;
const h = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cache-Control': 'no-store',
};
const srv = http.createServer((req, res) => {
  const body = { '/': page, '/parent.js': parent, '/child.js': child }[req.url];
  if (body === undefined) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { ...h, 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript' });
  res.end(body);
});
await new Promise((r) => srv.listen(0, r));
const browser = await chromium.launch();
console.log('chromium', browser.version());
const p = await browser.newPage();
await p.goto(`http://localhost:${srv.address().port}/`);
await p.waitForFunction(() => window.__log.length >= 4, null, { timeout: BLOCK_MS + 5000 });
console.log(JSON.stringify(await p.evaluate(() => window.__log)));
await browser.close();
srv.close();
