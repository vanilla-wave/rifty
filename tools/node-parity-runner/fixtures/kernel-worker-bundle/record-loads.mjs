// Preload (`--import <this>?log=<file>`): one line per module this thread's loader loads —
// `<format>\t<import|require>\t<url>`. CommonJS on an `import` line is what cjs_lexer parses (#665).
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const log = new URL(import.meta.url).searchParams.get('log');
if (log === null) throw new Error('record-loads.mjs needs ?log=<file>');
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    const via = context.conditions.includes('require') ? 'require' : 'import';
    appendFileSync(log, `${loaded.format}\t${via}\t${url}\n`);
    return loaded;
  },
});
