# Node 24.14–24.18: Worker terminate during an ESM→CommonJS preparse aborts the process — repro

For `toolchain-build/parity-native-cjs-lexer-crash` (#665). Plain Node, no rifty, no third-party
code. Local 2026-12-07, WSL2, 20 CPUs, load 1.1–3.3, one process per attempt; terminate 28–80 ms
after construction (the window where the 400-module preparse runs).

| Node | direct terminate (`one.mjs`) | parent terminate cascading to 2 loading children (`nested.mjs`) |
|---|---|---|
| 24.16.0 | 28/80 aborted | 32/60 aborted |
| 24.18.0 | 25/80 aborted | not run |
| 24.19.0 | 0/80, plus 0 of 1000 terminates in one process (`drive.mjs 1000 80`) | 0/60 |

Abort = exit 134, `FATAL ERROR: v8::ToLocalChecked Empty MaybeLocal`, `node::cjs_lexer::Parse`,
JS stack `cjsPreparseModuleExports`. Upstream: nodejs/node#63323, fixed by #63885 in v24.19.0.

Sweep the delay over 28–80 ms, e.g.:

```
node gen.cjs                     # graph/m0..399.cjs + entry.mjs
for i in $(seq 80); do node one.mjs $((28 + i % 53)); echo $?; done | grep -c 134
for i in $(seq 60); do node nested.mjs $((28 + i % 53)); echo $?; done | grep -c 134
```

`gen.cjs`:

```js
// node gen.cjs — writes graph/m0..399.cjs (150 exports each) and entry.mjs importing them all
const fs = require('fs');
fs.mkdirSync('graph', { recursive: true });
const body = '// ' + 'x'.repeat(200) + '\n';
for (let i = 0; i < 400; i++) {
  let s = '';
  for (let k = 0; k < 150; k++) s += `exports.f${k}=function(a){return a+${k}};\n` + body;
  fs.writeFileSync(`graph/m${i}.cjs`, s);
}
let e = '';
for (let i = 0; i < 400; i++) e += `import * as m${i} from "./graph/m${i}.cjs";\n`;
fs.writeFileSync('entry.mjs', e + 'setInterval(()=>{},1000);\n');
```

`one.mjs`:

```js
import { Worker } from 'node:worker_threads';
const delay = Number(process.argv[2]);
const w = new Worker(new URL('./entry.mjs', import.meta.url));
w.on('error', () => {});
await new Promise((r) => setTimeout(r, delay));
await w.terminate();
```

`nested.mjs`:

```js
// main → parent Worker → 2 child Workers loading entry.mjs; main terminates the parent after <delay> ms
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
if (isMainThread) {
  const delay = Number(process.argv[2]);
  const p = new Worker(new URL(import.meta.url));
  p.on('error', () => {});
  p.once('message', async () => { await new Promise((r) => setTimeout(r, delay)); await p.terminate(); });
} else {
  for (let i = 0; i < 2; i++) new Worker(new URL('./entry.mjs', import.meta.url)).on('error', () => {});
  parentPort.postMessage('children constructed');
}
```

`drive.mjs` (many terminates in one process; `tsx` arg boots each Worker with `--import tsx`):

```js
// usage: node drive.mjs <attempts> <maxDelayMs> [tsx]
import { Worker } from 'node:worker_threads';
const [attempts, maxDelay, useTsx] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4] === 'tsx'];
const entry = new URL('./entry.mjs', import.meta.url);
for (let i = 0; i < attempts; i++) {
  const delay = (i * 1.37) % maxDelay; // swept
  const w = new Worker(entry, useTsx ? { execArgv: ['--import', 'tsx'] } : {});
  w.on('error', () => {});
  await new Promise((r) => setTimeout(r, delay));
  await w.terminate();
  process.stderr.write('ok ' + i + ' ' + delay.toFixed(2) + '\n');
}
console.log('done', attempts);
```
