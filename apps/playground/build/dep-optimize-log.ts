import { appendFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import type { Logger } from 'vite';

/** Vite's optimizer lines: late discovery, and the full page reload it forces. */
const DEP_OPTIMIZE = /new dependencies optimized|optimized dependencies changed/;

/**
 * With `RIFTY_DEP_OPTIMIZE_LOG` (set by tools/ci/run-shard.mjs), append each dep-optimize
 * line as `<epoch ms>\t<text>`: a re-optimize after a lane's first test began is a hard error
 * there, never absorbed by a retry. Without the env the logger is returned untouched.
 */
export function recordDepOptimize(logger: Logger): Logger {
  const file = process.env.RIFTY_DEP_OPTIMIZE_LOG;
  if (!file) return logger;
  const info = logger.info.bind(logger);
  logger.info = (msg, options) => {
    if (DEP_OPTIMIZE.test(msg)) {
      appendFileSync(file, `${Date.now()}\t${stripVTControlCharacters(msg)}\n`);
    }
    info(msg, options);
  };
  return logger;
}
