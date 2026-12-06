import { appendFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import type { Logger } from 'vite';

/**
 * Vite's optimizer line logged right before the full page reload a late dependency forces
 * (Vite 5.4 `runOptimizer`). `new dependencies optimized` alone is no reload: it lands up to
 * 200 ms after the commit and changes nothing in the page.
 */
const DEP_RELOAD = /optimized dependencies changed\. reloading/;

/**
 * With `RIFTY_DEP_OPTIMIZE_LOG` (set by tools/ci/run-shard.mjs), append each dep-optimize
 * reload line as `<epoch ms>\t<text>`: a reload after a lane's first test began is a hard
 * error there, never absorbed by a retry. Without the env the logger is returned untouched.
 */
export function recordDepOptimize(logger: Logger): Logger {
  const file = process.env.RIFTY_DEP_OPTIMIZE_LOG;
  if (!file) return logger;
  const info = logger.info.bind(logger);
  logger.info = (msg, options) => {
    const text = stripVTControlCharacters(msg); // CI colors Vite's lines, mid-message too
    if (DEP_RELOAD.test(text)) appendFileSync(file, `${Date.now()}\t${text}\n`);
    info(msg, options);
  };
  return logger;
}
