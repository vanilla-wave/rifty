/**
 * `process.chdir` as `chdir(2)` + `getcwd(3)`: the walk is the link view's (a `..` after a link
 * is its target's parent), and the new cwd is where it landed, physical — what Node's
 * `process.cwd()` then reads.
 */
import { VfsError, isAbsolute } from '@riftydev/vfs';
import { fsError } from './fs-error-shape.ts';
import { syncMirror } from './fs-sync-mirror.ts';

/** The cwd `chdir(dir)` from `cwd` lands on; Node's error (`chdir '<cwd>' -> '<dir>'`) else. */
export function chdirTarget(dir: string, cwd: string): string {
  try {
    if (dir === '') throw new VfsError('ENOENT', dir);
    const real = syncMirror().realpathSync(
      isAbsolute(dir) ? dir : `${cwd === '/' ? '' : cwd}/${dir}`,
    );
    if (!syncMirror().statSync(real).isDirectory) throw new VfsError('ENOTDIR', dir);
    return real;
  } catch (error) {
    if (!(error instanceof VfsError)) throw error;
    throw fsError(error.code, cwd, 'chdir', dir);
  }
}
