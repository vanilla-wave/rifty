/**
 * What running a file means on this machine, decided by the file as the kernel
 * decides it (`execve` + `execvp`'s ENOEXEC fallback): its `#!` line, or no
 * `#!` at all. One answer for a typed command and a `child_process` spawn.
 *
 * The machine has `node` (any absolute `…/node`; declared), `sh` at `/bin/sh`
 * and `/usr/bin/sh`, `env` at `/usr/bin/env` and `/bin/env`. No executable bit
 * exists in the VFS yet: every regular file counts as executable (declared).
 */

import { NotImplementedError } from '@riftydev/io';

export type ExecutableKind =
  | { readonly kind: 'node' }
  /** `#!/bin/sh`, `#!/usr/bin/env sh`, or no `#!` (ENOEXEC → `sh file`). */
  | { readonly kind: 'sh-script' }
  /** `#!/usr/bin/env <program>` this machine lacks: env runs and exits 127. */
  | { readonly kind: 'env-miss'; readonly program: string }
  /** An absolute interpreter this machine lacks: `execve` fails with ENOENT. */
  | { readonly kind: 'bad-interpreter'; readonly interpreter: string };

const SH = new Set(['/bin/sh', '/usr/bin/sh']);
const ENV = new Set(['/usr/bin/env', '/bin/env']);
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function isNode(interpreter: string): boolean {
  return interpreter.startsWith('/') && interpreter.endsWith('/node');
}

/** Classify a file's bytes; an interpreter form rifty cannot run is a named refusal. */
export function classifyExecutable(bytes: Uint8Array): ExecutableKind {
  if (bytes[0] !== 0x23 || bytes[1] !== 0x21) return { kind: 'sh-script' };
  let end = bytes.indexOf(0x0a);
  if (end === -1) end = bytes.length;
  const line = decoder.decode(bytes.subarray(2, end)).replace(/\r$/u, '').trim();
  const space = line.search(/[ \t]/u);
  const interpreter = space === -1 ? line : line.slice(0, space);
  // Linux passes the rest of the line as ONE optional argument.
  const argument = space === -1 ? '' : line.slice(space).trim();
  if (ENV.has(interpreter)) {
    if (argument === '' || argument.startsWith('-') || /[ \t]/u.test(argument)) {
      throw new NotImplementedError(
        'shell.exec.env-interpreter',
        `interpreter line '#!${line}' passes options to env; rifty runs '#!/usr/bin/env <program>' only`,
      );
    }
    if (argument === 'node') return { kind: 'node' };
    if (argument === 'sh') return { kind: 'sh-script' };
    return { kind: 'env-miss', program: argument };
  }
  if (SH.has(interpreter) || isNode(interpreter)) {
    if (argument !== '') {
      throw new NotImplementedError(
        'shell.exec.interpreter-argument',
        `interpreter line '#!${line}' carries an argument rifty does not pass to its interpreter`,
      );
    }
    return SH.has(interpreter) ? { kind: 'sh-script' } : { kind: 'node' };
  }
  return { kind: 'bad-interpreter', interpreter };
}

/** The refusal for a shell script file: the rifty shell runs lines, not script files. */
export function shellScriptFileRefusal(path: string): NotImplementedError {
  return new NotImplementedError(
    'shell.script-file',
    `${path} is a shell script; rifty's sh runs typed lines and 'sh -c', not script files (no positional parameters)`,
  );
}
