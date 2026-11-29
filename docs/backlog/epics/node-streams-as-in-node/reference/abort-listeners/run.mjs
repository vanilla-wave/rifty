// PROBE driver: the programs in real Chromium, one fresh page per (variant, realm), on the
// playground dev server of a prepared tree (prepare.mjs): `coi` = the browser-unit harness page
// (Workbench's COI headers), `nocoi` = the no-COI SDK harness page. Listener counts and heap are read
// over CDP (DevTools' getEventListeners, Runtime.getHeapUsage) for the page or its worker.
// usage: node run.mjs --tree T --host coi|nocoi [--exe CHROME] [--port P] [--variants today,A,B,C,Cl,Cs,D,Df]
//          [--realms page,worker] [--only m9,m10] [--floor-shim auto|on|off] [--out FILE.jsonl]
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({
  options: {
    tree: { type: 'string' },
    host: { type: 'string', default: 'coi' },
    exe: { type: 'string' },
    port: { type: 'string', default: '5431' },
    variants: { type: 'string', default: 'today,A,B,C,Cl,Cs,D,Df' },
    realms: { type: 'string', default: 'page,worker' },
    only: { type: 'string', default: 'm9,m10,et,life,obs,bound,events,bench' },
    'floor-shim': { type: 'string', default: 'auto' },
    out: { type: 'string' },
  },
});
if (!o.out)
  throw new Error('--out FILE is required (records are appended; never the committed results/)');
const tree = o.tree;
if (!tree) throw new Error('--tree is required');
const { chromium } = createRequire(join(tree, 'package.json'))('@playwright/test');
const programs = Object.fromEntries(
  readdirSync(join(here, 'programs'))
    .filter((f) => f.endsWith('.cjs') && o.only.split(',').includes(f.slice(0, -4)))
    .sort(
      (a, b) =>
        o.only.split(',').indexOf(a.slice(0, -4)) - o.only.split(',').indexOf(b.slice(0, -4)),
    )
    .map((f) => [f, readFileSync(join(here, 'programs', f), 'utf8')]),
);
const port = Number(o.port);
const harness = o.host === 'coi' ? 'unit-harness.html' : 'no-coi-harness.html';
const origin = o.host === 'coi' ? `http://localhost:${port}` : `http://127.0.0.1:${port}`;
// A server already on the port is another tree's (shared machine): refuse rather than probe it.
const busy = await fetch(`${origin}/`).then(
  () => true,
  () => false,
);
if (busy) throw new Error(`port ${port} is in use; pick a free one (lsof -i :${port})`);
const server = spawn(
  'sh',
  [
    '-c',
    o.host === 'coi'
      ? `npx vite --force --port ${port} --strictPort`
      : 'npx vite optimize --config vite.no-coi.config.ts --force && npx vite --config vite.no-coi.config.ts',
  ],
  {
    cwd: join(tree, 'apps/playground'),
    env: { ...process.env, RIFTY_PLAYGROUND_PORT: String(port), RIFTY_NO_COI_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  },
);
let serverLog = '';
server.stdout.on('data', (d) => {
  serverLog += d;
});
server.stderr.on('data', (d) => {
  serverLog += d;
});
const stop = () => {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {}
};
process.on('exit', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    stop();
    process.exit(1);
  });
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${origin}/${harness}`)).ok) break;
  } catch {}
  if (i > 240) throw new Error(`dev server did not start:\n${serverLog}`);
  await new Promise((r) => setTimeout(r, 500));
}
const browser = await chromium.launch({
  executablePath: o.exe,
  args: ['--js-flags=--expose-gc'],
});
const version = browser.version();
const floor =
  o['floor-shim'] === 'auto' ? Number(version.split('.')[0]) < 125 : o['floor-shim'] === 'on';
const realmUrl = `/@fs${tree}/al-probe/realm.ts`;
const workerUrl = `/@fs${tree}/al-probe/worker.ts`;
const ref = readFileSync(join(tree, 'al-probe/REF.txt'), 'utf8').trim();

async function runOne(variant, realm) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  let workerSession;
  let nextId = 1000;
  const pending = new Map();
  cdp.on('Target.attachedToTarget', (e) => {
    if (e.targetInfo.type === 'worker') workerSession = e.sessionId;
  });
  cdp.on('Target.receivedMessageFromTarget', (e) => {
    const m = JSON.parse(e.message);
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  });
  await cdp.send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: false,
  });
  const send = (target, method, params = {}) => {
    if (target === 'page') return cdp.send(method, params);
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      cdp.send('Target.sendMessageToTarget', {
        sessionId: workerSession,
        message: JSON.stringify({ id, method, params }),
      });
    });
  };
  await page.exposeFunction('__alHost', async ({ op, type, realm: r }) => {
    if (op === 'heap') return (await send(r, 'Runtime.getHeapUsage')).usedSize;
    const res = await send(r, 'Runtime.evaluate', {
      expression: `(getEventListeners(globalThis.__alTarget)[${JSON.stringify(type)}] || []).length`,
      includeCommandLineAPI: true,
      returnByValue: true,
    });
    return res.result.value;
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
  await page.goto(`${origin}/${harness}`);
  const spec = { variant, realm, programs, floorShim: floor, url: `${origin}/${harness}` };
  const t0 = Date.now();
  const result = await page
    .evaluate(
      async ({ spec, realmUrl, workerUrl }) => {
        const host = (realm) => ({
          count: (type) => window.__alHost({ op: 'count', type, realm }),
          heap: () => window.__alHost({ op: 'heap', realm }),
        });
        if (spec.realm === 'page') {
          const { runAl } = await import(/* @vite-ignore */ realmUrl);
          return runAl(spec, host('page'));
        }
        const w = new Worker(workerUrl, { type: 'module' });
        const h = host('worker');
        return new Promise((resolve) => {
          w.addEventListener('error', (e) => resolve({ error: `worker error ${e.message}` }));
          w.addEventListener('message', async (e) => {
            const d = e.data;
            if (d.kind === 'ready') w.postMessage({ kind: 'run', spec });
            else if (d.kind === 'ask')
              w.postMessage({ kind: 'reply', id: d.id, value: await h[d.op](d.type) });
            else if (d.kind === 'done') resolve(d.result);
          });
        });
      },
      { spec, realmUrl, workerUrl },
    )
    .catch((error) => ({ error: String(error).split('\n')[0].slice(0, 300) }));
  const record = {
    host: o.host,
    chromium: version,
    variant,
    realm,
    floorShim: floor,
    core: ref,
    ms: Date.now() - t0,
    load: loadavg()
      .map((x) => x.toFixed(2))
      .join(' '),
    pageErrors,
    ...result,
  };
  appendFileSync(o.out, `${JSON.stringify(record)}\n`);
  await context.close();
  return record;
}

try {
  for (const variant of o.variants.split(','))
    for (const realm of o.realms.split(',')) {
      let r;
      try {
        r = await runOne(variant, realm);
      } catch (error) {
        console.log(
          `${variant} ${realm}: ${String(error).slice(0, 300)}\n${serverLog.slice(-3000)}`,
        );
        throw error;
      }
      const n = Object.values(r.lines ?? {}).reduce((a, l) => a + l.length, 0);
      console.log(
        `${o.host} ${version} ${variant} ${realm}: ${n} lines ${r.ms} ms${r.setup?.coreError ? ` coreError=${r.setup.coreError}` : ''}${r.error ? ` error=${r.error}` : ''}`,
      );
    }
} finally {
  await browser.close();
  stop();
}
process.exit(0);
