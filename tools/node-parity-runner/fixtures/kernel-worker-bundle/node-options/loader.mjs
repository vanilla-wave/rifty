// Async loader (its own thread): logs each CommonJS it loads under the `import` condition, the
// cjs_lexer parse #665 is.
import { appendFileSync } from 'node:fs';

let thread;
export function initialize(data) {
  thread = data;
}
export async function load(url, context, nextLoad) {
  const loaded = await nextLoad(url, context);
  if (String(loaded.format).startsWith('commonjs') && context.conditions?.includes('import')) {
    appendFileSync(thread.log, `loader\t${thread.kind}\t${url}\n`);
  }
  return loaded;
}
