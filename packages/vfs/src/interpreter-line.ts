/**
 * A file's `#!` line as Linux reads it (`fs/binfmt_script.c`): the first
 * BINPRM_BUF_SIZE bytes, spaces and tabs (not `\r`) around the interpreter and
 * at the line's end stripped; everything after the interpreter is ONE
 * argument — splitting it is `env -S`'s job, not the kernel's. The one parser
 * of a `#!` line: the shell runs a file by it, the module loader reads a bin
 * link by it.
 */

/** The kernel reads this many bytes of a file, `#!` included. */
const BINPRM_BUF_SIZE = 256;
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

export interface InterpreterLine {
  readonly interpreter: string;
  /** The rest of the line, one argument; `''` when none. */
  readonly argument: string;
}

const isSpaceTab = (byte: number | undefined): boolean => byte === 0x20 || byte === 0x09;

/**
 * `null`: no `#!`, no interpreter name, or one the buffer cuts (`execve`
 * ENOEXEC — a shell then runs the file as a script).
 */
export function parseInterpreterLine(bytes: Uint8Array): InterpreterLine | null {
  if (bytes[0] !== 0x23 || bytes[1] !== 0x21) return null;
  // A shorter file reads as NUL-padded: a C string ends the line there.
  const buffer = bytes.subarray(0, BINPRM_BUF_SIZE);
  let end = buffer.indexOf(0x0a);
  if (end === -1) {
    let name = 2;
    while (isSpaceTab(buffer[name])) name++;
    if (buffer.length === BINPRM_BUF_SIZE) {
      let terminator = name;
      while (
        terminator < buffer.length &&
        !isSpaceTab(buffer[terminator]) &&
        buffer[terminator] !== 0
      )
        terminator++;
      if (terminator === buffer.length) return null;
    }
    end = buffer.length;
  }
  const nul = buffer.subarray(0, end).indexOf(0);
  if (nul !== -1) end = nul;
  let start = 2;
  while (start < end && isSpaceTab(buffer[start])) start++;
  while (end > start && isSpaceTab(buffer[end - 1])) end--;
  if (start === end) return null;
  const line = decoder.decode(buffer.subarray(start, end));
  const separator = line.search(/[ \t]/u);
  if (separator === -1) return { interpreter: line, argument: '' };
  return {
    interpreter: line.slice(0, separator),
    argument: line.slice(separator).replace(/^[ \t]+/u, ''),
  };
}

/** `env` on a `#!` line: its argument names the program, or `-S` words do. */
const ENV_INTERPRETERS = new Set(['/usr/bin/env', '/bin/env']);

/**
 * The line starts `node`: an absolute `…/node`, or `env` naming `node`
 * (`env node`, `env -S node …`). Whether `env` then finds a `node` on `PATH`
 * is the lookup's question, not the line's.
 */
export function isNodeInterpreter(line: InterpreterLine): boolean {
  if (ENV_INTERPRETERS.has(line.interpreter)) {
    const words = line.argument.startsWith('-S')
      ? line.argument
          .slice(2)
          .split(/[ \t]+/u)
          .filter(Boolean)
      : [line.argument];
    return words[0] === 'node';
  }
  return line.interpreter.startsWith('/') && line.interpreter.endsWith('/node');
}
