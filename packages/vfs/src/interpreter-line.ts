/**
 * A file's `#!` line as Linux reads it (`fs/binfmt_script.c` `load_script`,
 * ported step by step): the first BINPRM_BUF_SIZE bytes, NUL-padded; spaces
 * and tabs (not `\r`) around the interpreter and before a newline stripped;
 * everything after the interpreter is ONE argument (splitting it is `env -S`'s
 * job). Each part is a C string: a NUL ends it, so a line without a newline
 * keeps its trailing spaces and a separator before the NUL is an empty argument.
 */

/** The kernel reads this many bytes of a file, `#!` included. */
const BINPRM_BUF_SIZE = 256;
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

export interface InterpreterLine {
  readonly interpreter: string;
  /** The rest of the line, one argument; `null` when none (`''` is an empty one). */
  readonly argument: string | null;
}

const isSpaceTab = (byte: number | undefined): boolean => byte === 0x20 || byte === 0x09;

/** The kernel's `next_non_spacetab(first, last)`: `last` included; -1 for none. */
function nextNonSpaceTab(buffer: Uint8Array, first: number, last: number): number {
  for (let at = first; at <= last; at++) if (!isSpaceTab(buffer[at])) return at;
  return -1;
}

/** The kernel's `next_terminator(first, last)`: a space, tab or NUL; -1 for none. */
function nextTerminator(buffer: Uint8Array, first: number, last: number): number {
  for (let at = first; at <= last; at++) {
    if (isSpaceTab(buffer[at]) || buffer[at] === 0) return at;
  }
  return -1;
}

/**
 * `null`: no `#!`, no interpreter name, or one the buffer cuts (`execve`
 * ENOEXEC — a shell then runs the file as a script).
 */
export function parseInterpreterLine(bytes: Uint8Array): InterpreterLine | null {
  if (bytes[0] !== 0x23 || bytes[1] !== 0x21) return null;
  const buffer = new Uint8Array(BINPRM_BUF_SIZE);
  buffer.set(bytes.subarray(0, BINPRM_BUF_SIZE));
  const bufEnd = BINPRM_BUF_SIZE - 1;
  let end = buffer.indexOf(0x0a);
  if (end === -1) {
    // No newline: an interpreter with no space, tab or NUL after it is cut.
    const name = nextNonSpaceTab(buffer, 2, bufEnd);
    if (name === -1 || nextTerminator(buffer, name, bufEnd) === -1) return null;
    end = bufEnd;
  }
  while (isSpaceTab(buffer[end - 1])) end--;
  const name = nextNonSpaceTab(buffer, 2, end);
  if (name === -1 || name === end) return null;
  const separator = nextTerminator(buffer, name, end);
  const argument =
    separator !== -1 && buffer[separator] !== 0 ? nextNonSpaceTab(buffer, separator, end) : -1;
  buffer[end] = 0;
  if (argument !== -1) buffer[separator] = 0;
  const cString = (from: number): string =>
    decoder.decode(buffer.subarray(from, buffer.indexOf(0, from)));
  return { interpreter: cString(name), argument: argument === -1 ? null : cString(argument) };
}

/** GNU env `-S`'s words: split on whitespace (`\r` too); a word starting `#` ends the line. */
export function splitEnvArguments(text: string): string[] {
  const words = text.split(/[ \t\n\v\f\r]+/u).filter(Boolean);
  const comment = words.findIndex((word) => word.startsWith('#'));
  return comment === -1 ? words : words.slice(0, comment);
}

/**
 * Answers for one form only: an absolute `…/node` interpreter (`#!/usr/local/bin/node`).
 * `#!/usr/bin/env node` and `#!/usr/bin/env -S node …` are false here: `@riftydev/shell`'s
 * `envForm` (`executable-file.ts`) reads the env forms, and env's `PATH` lookup decides them.
 */
export function isNodeInterpreter(line: InterpreterLine): boolean {
  return line.interpreter.startsWith('/') && line.interpreter.endsWith('/node');
}
