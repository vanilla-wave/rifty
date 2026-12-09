/**
 * Inputs of Node v24.16.0's generated `lib/path.js` (ADR-0574 pipeline): io's Node `primordials`,
 * `internal/validators`, `internal/util` (`isWindows`, `getLazy`), the active process (`cwd`, `env`,
 * `platform`). `matchesGlob` (Node's `internal/fs/glob`) is a named gap. rifty takes `win32`;
 * `node:path` itself stays rifty's POSIX module (`../path.ts`).
 */
import { NotImplementedError, primordials } from '@riftydev/io';
import { validators } from '../../internal/node-validators.ts';
import { publicNodeProcess } from '../process-public.ts';
import { getProcessCwd } from '../process.ts';
import createNodePath from './generated/path.js';

const active = (): { env: Record<string, string | undefined>; platform: string } =>
  publicNodeProcess() as { env: Record<string, string | undefined>; platform: string };

/** The active process at call time; `cwd` is the one `fs` and rifty's `path.resolve` use. */
const processFacade = {
  cwd: (): string => getProcessCwd(),
  get env(): Record<string, string | undefined> {
    return active().env;
  },
  get platform(): string {
    return active().platform;
  },
};

/** `internal/util` `getLazy`. */
function getLazy<T>(initializer: () => T): () => T {
  let value: T;
  let initialized = false;
  return () => {
    if (!initialized) {
      value = initializer();
      initialized = true;
    }
    return value;
  };
}

const MODULES: Readonly<Record<string, unknown>> = {
  'internal/validators': validators,
  'internal/util': { isWindows: processFacade.platform === 'win32', getLazy },
  'internal/fs/glob': {
    matchGlobPattern(): never {
      throw new NotImplementedError('path.matchesGlob', "Node's glob matcher is not in rifty");
    },
  },
};

const nodePath = createNodePath(
  primordials as Readonly<Record<string, unknown>>,
  (id) => {
    if (!Object.hasOwn(MODULES, id)) throw new Error(`path-node: no binding for ${id}`);
    return MODULES[id];
  },
  processFacade,
);

/** Node's `path.win32`: Windows semantics on any host, as Node gives them on POSIX. */
export const win32 = nodePath.win32;
