// The Node column: the same programs under live Node, `al` over Node's own getEventListeners,
// `--expose-gc` and `internal/event_target`'s symbols (`--expose-internals`); `al.url` a local server.
// usage: node --expose-gc --expose-internals node-column.mjs [--only m9,m10,...] [--out FILE.jsonl]
import { appendFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({
  options: {
    only: { type: 'string', default: 'm9,m10,et,life,obs,bound,events,bench' },
    out: { type: 'string' },
  },
});
if (!o.out)
  throw new Error('--out FILE is required (records are appended; never the committed results/)');
const require = createRequire(import.meta.url);
const { getEventListeners } = require('node:events');
const { kResistStopPropagation, kWeakHandler } = require('internal/event_target');
const server = createServer((_q, s) => s.end('ok')).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const gc = async () => {
  for (let i = 0; i < 3; i++) {
    globalThis.gc();
    await settle(30);
  }
};
const lines = {};
const al = {
  variant: 'node',
  realm: 'node',
  url: `http://127.0.0.1:${server.address().port}/`,
  sym: { resist: kResistStopPropagation, weak: kWeakHandler },
  out: () => {},
  gc,
  heap: async () => {
    await gc();
    return process.memoryUsage().heapUsed;
  },
  count: async (t, type = 'abort') => getEventListeners(t, type).length,
};
const t0 = Date.now();
const names = o.only
  .split(',')
  .map((n) => `${n}.cjs`)
  .filter((f) => readdirSync(join(here, 'programs')).includes(f));
for (const name of names) {
  const out = [];
  lines[name] = out;
  al.out = (l) => out.push(l);
  try {
    await require(join(here, 'programs', name))(al);
  } catch (e) {
    out.push(`program threw ${e?.name}: ${e?.message}`);
  }
}
const record = {
  host: 'node',
  chromium: null,
  node: process.version,
  variant: 'node',
  realm: 'node',
  ms: Date.now() - t0,
  load: loadavg()
    .map((x) => x.toFixed(2))
    .join(' '),
  lines,
};
appendFileSync(o.out, `${JSON.stringify(record)}\n`);
server.close();
console.log(`node ${process.version}: ${Object.values(lines).flat().length} lines`);
process.exit(0);
