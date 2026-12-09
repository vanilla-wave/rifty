/**
 * A file's `#!` line as Linux reads it (`fs/binfmt_script.c`): the first
 * BINPRM_BUF_SIZE bytes (a line without a newline ends at byte 255), spaces and tabs (not `\r`) around the interpreter and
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
  // The kernel's buffer: a shorter file reads NUL-padded, so a C string ends the line there.
  const buffer = new Uint8Array(BINPRM_BUF_SIZE);
  buffer.set(bytes.subarray(0, BINPRM_BUF_SIZE));
  let end = buffer.indexOf(0x0a);
  if (end === -1) {
    // No newline: the last byte is the string's NUL, so the line ends before it; an
    // interpreter that reaches it is cut (ENOEXEC).
    const bufEnd = BINPRM_BUF_SIZE - 1;
    let name = 2;
    while (name < bufEnd && isSpaceTab(buffer[name])) name++;
    if (name === bufEnd) return null;
    let terminator = name;
    while (terminator < bufEnd && !isSpaceTab(buffer[terminator]) && buffer[terminator] !== 0)
      terminator++;
    if (terminator === bufEnd) return null;
    end = bufEnd;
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

/** GNU env `-S`'s words: split on whitespace (`\r` too); a word starting `#` ends the line. */
export function splitEnvArguments(text: string): string[] {
  const words = text.split(/[ \t\n\v\f\r]+/u).filter(Boolean);
  const comment = words.findIndex((word) => word.startsWith('#'));
  return comment === -1 ? words : words.slice(0, comment);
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
      ? splitEnvArguments(line.argument.slice(2))
      : [line.argument];
    return words[0] === 'node';
  }
  return line.interpreter.startsWith('/') && line.interpreter.endsWith('/node');
}
