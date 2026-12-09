import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { type ChildCommandLookup, createShellChildCommands } from '../src/child-commands.ts';
import { type BinExecutor, Shell } from '../src/index.ts';

const NODE_BIN = '#!/usr/bin/env node\nconsole.log(1);\n';

function recording(): { calls: string[]; execBin: BinExecutor } {
  const calls: string[] = [];
  return {
    calls,
    execBin: async (path, args) => {
      calls.push([path, ...args].join(' '));
      return 0;
    },
  };
}

describe('Shell PATH resolution', () => {
  it('finds a bare name through the env PATH before the upward .bin', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({
      '/tools/bin/tool': NODE_BIN,
      '/proj/node_modules/.bin/tool': NODE_BIN,
    });
    const { calls, execBin } = recording();
    const shell = new Shell({ cwd: '/proj', env: { PATH: '/tools/bin' }, fileSystem, execBin });

    expect(await shell.run('which tool')).toMatchObject({ stdout: '/tools/bin/tool\n' });
    await shell.run('tool a');
    expect(calls).toEqual(['/tools/bin/tool a']);
  });

  it('a prefix PATH assignment resolves that command; an empty entry is the cwd', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/proj/tool': NODE_BIN, '/other/tool': NODE_BIN });
    const { calls, execBin } = recording();
    const shell = new Shell({ cwd: '/proj', env: { PATH: '/other' }, fileSystem, execBin });

    await shell.run('PATH=: tool');
    await shell.run('tool');
    expect(calls).toEqual(['/proj/tool', '/other/tool']);
  });

  it('without PATH a bare name still falls to the upward .bin', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/proj/node_modules/.bin/tool': NODE_BIN, '/proj/src/a': '' });
    const { calls, execBin } = recording();
    const shell = new Shell({ cwd: '/proj/src', fileSystem, execBin });

    await shell.run('tool');
    expect(calls).toEqual(['/proj/node_modules/.bin/tool']);
  });

  // Node 24.16.0 (dash): `exec('onlybin')` beside node_modules/.bin/onlybin, `.bin` not on PATH
  // → 127 `sh: 1: onlybin: not found`.
  it('upwardBin: false (child_process sh -c) finds a bare name on PATH only', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/proj/node_modules/.bin/tool': NODE_BIN, '/tools/tool2': NODE_BIN });
    const { calls, execBin } = recording();
    const shell = new Shell({
      cwd: '/proj',
      env: { PATH: '/tools' },
      fileSystem,
      execBin,
      upwardBin: false,
    });

    expect((await shell.run('tool')).exitCode).toBe(127);
    await shell.run('tool2');
    expect(calls).toEqual(['/tools/tool2']);
  });
});

describe('Shell runs a file by its #! line', () => {
  it.each([
    ['#!/usr/bin/env node\n', 'node'],
    ['#!/usr/local/bin/node --\n', 'interpreter-argument'],
    ['#!/usr/bin/node\n', 'node'],
  ])('%j', async (head, expected) => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/p/x': `${head}1\n` });
    const { calls, execBin } = recording();
    const shell = new Shell({ cwd: '/p', fileSystem, execBin });
    if (expected === 'node') {
      expect(await shell.run('./x')).toMatchObject({ exitCode: 0 });
      expect(calls).toEqual(['/p/x']);
    } else {
      expect(await shell.run('./x')).toMatchObject({
        exitCode: 1,
        stderr: expect.stringMatching(/shell\.exec\.interpreter-argument/),
      });
    }
  });

  it('a file with no #! (or #!/bin/sh) is a named refusal: no positional parameters yet', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/p/plain': 'echo hi\n', '/p/sh': '#!/bin/sh\necho hi\n' });
    const { calls, execBin } = recording();
    const shell = new Shell({ cwd: '/p', fileSystem, execBin });
    for (const line of ['./plain', './sh']) {
      expect(await shell.run(line)).toMatchObject({
        exitCode: 1,
        stderr: expect.stringMatching(/Not implemented: shell\.script-file/),
      });
    }
    expect(calls).toEqual([]);
  });

  it('env with a missing program and an absent interpreter exit 127 as dash reports them', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({
      '/p/envmiss': '#!/usr/bin/env no-such-prog\n',
      '/p/bad': '#!/no/such/interp\n',
    });
    const shell = new Shell({ cwd: '/p', fileSystem, execBin: recording().execBin });
    expect(await shell.run('./envmiss')).toMatchObject({
      exitCode: 127,
      stderr: "/usr/bin/env: 'no-such-prog': No such file or directory\n",
    });
    expect(await shell.run('./bad')).toMatchObject({
      exitCode: 127,
      stderr: './bad: /no/such/interp: bad interpreter: No such file or directory\n',
    });
  });
});

describe('child_process lookup (execvp)', () => {
  const at = (env: Record<string, string> = {}) => ({ cwd: '/p', env });
  const kind = (lookup: ChildCommandLookup) =>
    lookup.kind === 'error' ? lookup.code : lookup.kind;

  it("sh in /bin or /usr/bin is this shell; bash is absent; the shell's commands are named refusals", () => {
    const fs = new MemoryFsSync();
    fs.loadFixture({ '/mine/ls': NODE_BIN });
    const commands = createShellChildCommands({ fileSystem: () => fs });
    expect(kind(commands.lookup('sh', ['-c', 'true'], at()))).toBe('program');
    expect(kind(commands.lookup('/bin/sh', ['-c', 'true'], at()))).toBe('program');
    expect(kind(commands.lookup('/usr/bin/sh', ['-c', 'true'], at()))).toBe('program');
    expect(kind(commands.lookup('bash', ['-c', 'true'], at()))).toBe('ENOENT');
    // `sh -c` runs these; ENOENT would tell a tool the machine lacks them.
    const echo = commands.lookup('echo', ['x'], at());
    expect(echo.kind === 'refusal' && echo.error.message).toMatch(
      /child_process\.spawn\.shell-command/,
    );
    expect(kind(commands.lookup('git', ['status'], at({ PATH: '/usr/local/bin' })))).toBe(
      'refusal',
    );
    expect(kind(commands.lookup('/usr/bin/env', ['node'], at()))).toBe('refusal');
    expect(kind(commands.lookup('cd', ['/'], at()))).toBe('ENOENT');
    // A PATH without a program directory finds none; a real file earlier on PATH wins.
    expect(kind(commands.lookup('echo', ['x'], at({ PATH: '/nowhere' })))).toBe('ENOENT');
    expect(kind(commands.lookup('ls', [], at({ PATH: '/mine:/bin' })))).toBe('node');
    // PATH without /bin: execvp finds no sh.
    expect(kind(commands.lookup('sh', ['-c', 'true'], at({ PATH: '/nowhere' })))).toBe('ENOENT');
  });

  it('sh with anything but -c <line> is a named refusal', () => {
    const commands = createShellChildCommands({ fileSystem: () => new MemoryFsSync() });
    const lookup = commands.lookup('sh', ['script.sh'], at());
    expect(lookup.kind === 'refusal' && lookup.error.message).toMatch(
      /child_process\.sh\.invocation/,
    );
    expect(kind(commands.lookup('sh', ['-c', 'echo $0', 'name'], at()))).toBe('refusal');
  });

  it('PATH hits by #! line; a directory is EACCES, the search goes on', () => {
    const fs = new MemoryFsSync();
    fs.loadFixture({
      '/a/tool/inner': '',
      '/b/tool': NODE_BIN,
      '/c/only-dir/x': '',
      '/b/script': 'echo hi\n',
      '/b/bad': '#!/no/such\n',
      '/d/bad': NODE_BIN,
    });
    const commands = createShellChildCommands({ fileSystem: () => fs });
    // A `#!…node` file is `node <file>` itself: one process, as `execve` replaces the image.
    expect(commands.lookup('tool', ['x'], at({ PATH: '/a:/b' }))).toEqual({
      kind: 'node',
      argv: ['/b/tool', 'x'],
    });
    // execvp: an interpreter this machine lacks is execve's ENOENT; the search goes on.
    expect(kind(commands.lookup('bad', [], at({ PATH: '/b:/d' })))).toBe('node');
    expect(kind(commands.lookup('only-dir', [], at({ PATH: '/c' })))).toBe('EACCES');
    expect(kind(commands.lookup('script', [], at({ PATH: '/b' })))).toBe('refusal');
    expect(kind(commands.lookup('bad', [], at({ PATH: '/b' })))).toBe('ENOENT');
    expect(kind(commands.lookup('./missing', [], at()))).toBe('ENOENT');
  });

  it('sh -c runs the line in a fresh shell with the given cwd and env', async () => {
    const fs = new MemoryFsSync();
    fs.loadFixture({ '/p/f.txt': 'content\n' });
    const commands = createShellChildCommands({ fileSystem: () => fs });
    const lookup = commands.lookup('sh', ['-c', 'cat f.txt && echo $X; true && false'], at());
    if (lookup.kind !== 'program') throw new Error('expected a program');
    let out = '';
    const exit = await lookup.run({
      cwd: '/p',
      env: { X: 'x-value' },
      stdout: {
        write: (chunk) => {
          out += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
        },
      },
      stderr: { write: () => {} },
      programs: [],
      spawn: async () => {
        throw new Error('no child in this line');
      },
    });
    expect(out).toBe('content\nx-value\n');
    expect(exit).toEqual({ code: 1, signal: null });
  });
});
