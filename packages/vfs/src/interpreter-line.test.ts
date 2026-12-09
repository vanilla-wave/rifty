import { describe, expect, it } from 'vitest';
import { isNodeInterpreter, parseInterpreterLine } from './interpreter-line.ts';

const parse = (text: string) => parseInterpreterLine(new TextEncoder().encode(text));

// Linux 6.18 (fs/binfmt_script.c), measured with dash + GNU env 9.4: parity
// child_process/command-lookup-matrix carries the forms a process can show.
describe('parseInterpreterLine', () => {
  it('the rest of the line is ONE argument; spaces and tabs around it go, \\r stays', () => {
    expect(parse('#!/usr/bin/env node\nx')).toEqual({
      interpreter: '/usr/bin/env',
      argument: 'node',
    });
    expect(parse('#! \t/usr/bin/env\t node --a  b \t\n')).toEqual({
      interpreter: '/usr/bin/env',
      argument: 'node --a  b',
    });
    expect(parse('#!/usr/bin/env node\r\n')).toEqual({
      interpreter: '/usr/bin/env',
      argument: 'node\r',
    });
    expect(parse('#!/bin/sh\r\n')).toEqual({ interpreter: '/bin/sh\r', argument: '' });
    expect(parse('#!/usr/bin/node')).toEqual({ interpreter: '/usr/bin/node', argument: '' });
  });

  it('no #!, no interpreter name: null', () => {
    expect(parse('echo hi\n')).toBeNull();
    expect(parse('#!\n')).toBeNull();
    expect(parse('#!  \t\n')).toBeNull();
    expect(parse('')).toBeNull();
  });

  it('the kernel reads 256 bytes: an argument past them is cut, a cut interpreter is ENOEXEC (null)', () => {
    const cut = `#!/usr/bin/env -S node -C matrix${' '.repeat(250)}x\n`;
    expect(parse(cut)).toEqual({ interpreter: '/usr/bin/env', argument: '-S node -C matrix' });
    expect(parse(`#!/usr/bin/${'a'.repeat(300)}\n`)).toBeNull();
    // No newline in 256 bytes: byte 255 is the string's NUL (Node 24 + GNU env: a 240-byte name).
    expect(parse(`#!/usr/bin/env ${'x'.repeat(300)}`)?.argument).toBe('x'.repeat(240));
    // An interpreter that runs into byte 255 is cut, even in a 255-byte file.
    expect(parse(`#!/${'a'.repeat(252)}`)).toBeNull();
    // Shorter than the buffer without a newline: the file's end ends the line.
    expect(parse(`#!/usr/bin/${'a'.repeat(200)}`)?.interpreter).toBe(`/usr/bin/${'a'.repeat(200)}`);
    // A NUL ends the line as a C string does.
    expect(parse('#!/usr/bin/env node\0junk\n')).toEqual({
      interpreter: '/usr/bin/env',
      argument: 'node',
    });
  });
});

describe('isNodeInterpreter', () => {
  it.each([
    ['#!/usr/bin/env node\n', true],
    ['#!/usr/bin/env -S node --no-warnings\n', true],
    ['#!/usr/local/bin/node\n', true],
    ['#!/usr/bin/env ts-node\n', false],
    ['#!/usr/bin/env vite-node\n', false],
    ['#!/usr/bin/node-18\n', false],
    ['#!/usr/bin/env node\r\n', false],
    ['#!/usr/bin/env node --no-warnings\n', false],
    ['#!/bin/sh\n', false],
  ])('%j → %s', (head, expected) => {
    const line = parse(head);
    expect(line !== null && isNodeInterpreter(line)).toBe(expected);
  });
});
