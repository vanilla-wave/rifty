/** `opendir`'s own pieces: Node's `Dir` options and an async open's failure. */
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { getOptions } from './fs-arguments.ts';

/**
 * An async `opendir`'s failure as Node's `uvException` gives it: the path named (a sync one's is
 * pathless, `PATHLESS_SYSCALLS`).
 */
export function opendirFailure(error: unknown, path: string): unknown {
  const e = error as NodeJS.ErrnoException;
  if (!(error instanceof Error) || e.syscall !== 'opendir' || 'path' in e) return error;
  return Object.assign(new Error(`${e.message} '${path}'`), {
    errno: e.errno,
    code: e.code,
    syscall: 'opendir',
    path,
  });
}

/** Node's `Dir` constructor: `{ bufferSize: 32, ...options }`, a positive uint32. */
export function dirBufferSize(options: unknown): number {
  const { bufferSize } = { bufferSize: 32, ...getOptions(options, { encoding: 'utf8' }) };
  if (typeof bufferSize !== 'number')
    throw invalidArgType('"options.bufferSize" property', 'of type number', bufferSize);
  if (!Number.isInteger(bufferSize))
    throw outOfRange('options.bufferSize', 'an integer', bufferSize);
  if (bufferSize < 1 || bufferSize > 4_294_967_295)
    throw outOfRange('options.bufferSize', '>= 1 && <= 4294967295', bufferSize);
  return bufferSize;
}
