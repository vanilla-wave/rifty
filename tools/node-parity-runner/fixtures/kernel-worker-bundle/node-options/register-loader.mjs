// `NODE_OPTIONS=--import <this>`: logs the thread it ran in and registers `loader.mjs` (its own
// thread) there.
import { appendFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';

const kind = createRequire(import.meta.url)('./thread-kind.cjs');
appendFileSync(process.env.RIFTY_PRELOAD_LOG, `import\t${kind}\n`);
register('./loader.mjs', import.meta.url, { data: { kind, log: process.env.RIFTY_PRELOAD_LOG } });
