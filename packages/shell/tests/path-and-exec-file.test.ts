import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { type ChildCommandLookup, createShellChildCommands } from '../src/child-commands.ts';
import { type BinExecutor, Shell } from '../src/index.ts';

// env finds node on PATH (Linux): a PATH that runs one holds node's dir, `/usr/local/bin` here.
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
    const shell = new Shell({
      cwd: '/proj',
      env: { PATH: '/tools/bin:/usr/local/bin' },
      fileSystem,
      execBin,
    });

    expect(await shell.run('which tool')).toMatchObject({ stdout: '/tools/bin/tool\n' });
    await shell.run('tool a');
    expect(calls).toEqual(['/tools/bin/tool a']);
  });

  it('a prefix PATH assignment resolves that command; an empty entry is the cwd', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/proj/tool': NODE_BIN, '/other/tool': NODE_BIN });
    const { calls, execBin } = recording();
    const env = { PATH: '/other:/usr/local/bin' };
    const shell = new Shell({ cwd: '/proj', env, fileSystem, execBin });

    await shell.run('PATH=:/usr/local/bin tool');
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
  it('binSh (child_process sh -c) finds a bare name on PATH only', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/proj/node_modules/.bin/tool': NODE_BIN, '/tools/tool2': NODE_BIN });
    const { calls, execBin } = recording();
    const shell = new Shell({
      cwd: '/proj',
      env: { PATH: '/tools:/usr/local/bin' },
      fileSystem,
      execBin,
      binSh: true,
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

  // Linux 6.18 + GNU env 9.4: `#!/usr/bin/env NAME=v node` re-runs the file without end (timeout
  // 124); an interpreter the 256-byte buffer cuts is ENOEXEC, dash runs the file as a script.
  it('#! forms Linux cannot finish or runs as a script are named refusals', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({
      '/p/assign': '#!/usr/bin/env NODE_OPTIONS=x node\n',
      '/p/quoted': '#!/usr/bin/env -S node "a b"\n',
      '/p/cut': `#!/usr/bin/${'a'.repeat(300)}\n`,
      '/p/flags': '#!/usr/bin/env -S node -C x\n',
    });
    const shell = new Shell({ cwd: '/p', fileSystem, execBin: recording().execBin });
    for (const [line, member] of [
      ['./assign', 'shell.exec.env-interpreter'],
      ['./quoted', 'shell.exec.env-interpreter'],
      ['./cut', 'shell.script-file'],
      // The terminal runs node options through its `node` command; this one has none.
      ['./flags', 'shell.exec.node-option'],
    ] as const) {
      expect(await shell.run(line)).toMatchObject({
        exitCode: 1,
        stderr: expect.stringContaining(member),
      });
    }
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
  // Node 24.16.0 (dash + GNU env): env finds its program on PATH past an absent interpreter
  // (parity child_process/command-identity).
  it('#!/usr/bin/env <program> runs the program found on PATH with the file as its argument', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({
      '/first/tool': '#!/absent/interp\n',
      '/second/tool': NODE_BIN,
      '/p/alias': '#!/usr/bin/env tool\n',
    });
    const { calls, execBin } = recording();
    const env = { PATH: '/first:/second:/usr/local/bin' };
    const shell = new Shell({ cwd: '/p', env, fileSystem, execBin });
    expect(await shell.run('./alias a')).toMatchObject({ exitCode: 0 });
    expect(calls).toEqual(['/second/tool /p/alias a']);
  });

  it('as /bin/sh a PATH search goes past a file whose interpreter is absent; the terminal reports it', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/first/tool': '#!/absent/interp\n', '/second/tool': NODE_BIN });
    const env = { PATH: '/first:/second:/usr/local/bin' };
    const sh = recording();
    const binSh = new Shell({ cwd: '/', env, fileSystem, execBin: sh.execBin, binSh: true });
    expect(await binSh.run('tool')).toMatchObject({ exitCode: 0 });
    expect(sh.calls).toEqual(['/second/tool']);
    const terminal = new Shell({ cwd: '/', env, fileSystem, execBin: recording().execBin });
    expect(await terminal.run('tool')).toMatchObject({
      exitCode: 127,
      stderr: 'tool: /absent/interp: bad interpreter: No such file or directory\n',
    });
  });
});

describe('env and an unset PATH (GNU env, dash; parity child_process/sh-env-command)', () => {
  it('env [-i] [-u NAME] [NAME=value]… [command] runs the command with that environment', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/bin/tool': NODE_BIN });
    const seen: Record<string, string>[] = [];
    const shell = new Shell({
      cwd: '/',
      env: { PATH: '/bin', HOME: '/h' },
      fileSystem,
      execBin: async (_path, _args, ctx) => {
        seen.push({ ...ctx.env });
        return 0;
      },
    });
    expect((await shell.run('env -i FOO=1 env')).stdout).toBe('FOO=1\n');
    await shell.run('env -u HOME BAR=2 tool');
    expect(seen).toEqual([{ PATH: '/bin', BAR: '2' }]);
    expect(await shell.run('env no-such-tool')).toMatchObject({
      exitCode: 127,
      stderr: "env: 'no-such-tool': No such file or directory\n",
    });
    expect((await shell.run('env -u')).exitCode).toBe(125);
    expect((await shell.run('env -u a=b true')).exitCode).toBe(125);
    // env's execvp: its own PATH decides; `cd` is no program; `test` is, and is a gap.
    expect((await shell.run('env PATH=/nowhere echo hi')).exitCode).toBe(127);
    expect((await shell.run('env cd /')).exitCode).toBe(127);
    expect(shell.cwd).toBe('/');
    expect((await shell.run('env echo found')).stdout).toBe('found\n');
    expect(await shell.run('env test 1 = 1')).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining('shell.builtin'),
    });
    expect(await shell.run('env -C / ls')).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining('shell.env.option'),
    });
  });

  it("an unset PATH reads dash's default in /bin/sh only, and is not exported", async () => {
    const seen: Record<string, string>[] = [];
    const execBin = recording().execBin;
    const binSh = new Shell({ cwd: '/', env: {}, binSh: true, execBin });
    binSh.registerCommand('node', async (_args, ctx) => {
      seen.push({ ...ctx.env });
      return 0;
    });
    expect((await binSh.run('echo "[$PATH]"')).stdout).toBe(
      '[/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin]\n',
    );
    await binSh.run('node x');
    expect(seen).toEqual([{}]);
    expect((await new Shell({ cwd: '/', env: {} }).run('echo "[$PATH]"')).stdout).toBe('[]\n');
  });

  it('#!/usr/bin/env <a command of this shell> is a named refusal, never a miss', async () => {
    const fileSystem = new MemoryFsSync();
    fileSystem.loadFixture({ '/p/catself': '#!/usr/bin/env cat\nhi\n' });
    const shell = new Shell({
      cwd: '/p',
      env: { PATH: '/bin' },
      fileSystem,
      execBin: recording().execBin,
    });
    expect(await shell.run('./catself')).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining('shell.exec.env-command'),
    });
    const lookup = createShellChildCommands({ fileSystem: () => fileSystem }).lookup(
      '/p/catself',
      [],
      { cwd: '/p', env: { PATH: '/usr/bin' }, programs: [] },
    );
    expect(lookup.kind === 'refusal' && lookup.error.message).toMatch(
      /child_process\.spawn\.shell-command/,
    );
  });
});

describe('child_process lookup (execvp)', () => {
  const at = (env: Record<string, string> = {}) => ({
    cwd: '/p',
    env,
    programs: ['node', 'ps', 'kill'],
  });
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
    expect(kind(commands.lookup('git', ['status'], at({ PATH: '/usr/bin' })))).toBe('refusal');
    // node's install dir holds node alone (parity command-lookup-matrix, node-dir-only).
    expect(kind(commands.lookup('git', ['status'], at({ PATH: '/usr/local/bin' })))).toBe('ENOENT');
    expect(kind(commands.lookup('/usr/bin/env', ['node'], at()))).toBe('refusal');
    expect(kind(commands.lookup('cd', ['/'], at()))).toBe('ENOENT');
    // A PATH without a program directory finds none; a real file earlier on PATH wins.
    expect(kind(commands.lookup('echo', ['x'], at({ PATH: '/nowhere' })))).toBe('ENOENT');
    expect(kind(commands.lookup('ls', [], at({ PATH: '/mine:/bin' })))).toBe('node');
    // PATH without /bin: execvp finds no sh.
    expect(kind(commands.lookup('sh', ['-c', 'true'], at({ PATH: '/nowhere' })))).toBe('ENOENT');
  });

  // Node 24.16.0 + dash: a directory named like the command alone on PATH is execvp's EACCES
  // (spawn EACCES; dash 127 «Permission denied»; GNU env 126) — parity command-lookup-matrix
  // situation directory-only. In a program dir it shadows this machine's program of that name.
  it('a directory in a program dir shadows its program: EACCES, never the program', async () => {
    const fs = new MemoryFsSync();
    fs.loadFixture({ '/usr/local/bin/cat/x': '', '/usr/local/bin/node/x': '' });
    const commands = createShellChildCommands({ fileSystem: () => fs });
    const only = at({ PATH: '/usr/local/bin' });
    expect(kind(commands.lookup('cat', [], only))).toBe('EACCES');
    expect(kind(commands.lookup('node', [], only))).toBe('EACCES');
    // A later program dir still has it.
    expect(kind(commands.lookup('node', [], at({ PATH: '/usr/local/bin:/usr/bin' })))).toBe(
      'machine',
    );
    const { execBin } = recording();
    const shell = new Shell({
      cwd: '/',
      env: { PATH: '/usr/local/bin' },
      fileSystem: fs,
      execBin,
      binSh: true,
    });
    const ran = await shell.run('cat');
    expect(ran.exitCode).toBe(127);
    const env = await shell.run('/usr/bin/env cat');
    expect([env.exitCode, env.stderr]).toEqual([126, "env: 'cat': Permission denied\n"]);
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
    expect(commands.lookup('tool', ['x'], at({ PATH: '/a:/b:/usr/local/bin' }))).toEqual({
      kind: 'node',
      argv: ['/b/tool', 'x'],
    });
    // execvp: an interpreter this machine lacks is execve's ENOENT; the search goes on.
    expect(kind(commands.lookup('bad', [], at({ PATH: '/b:/d:/usr/local/bin' })))).toBe('node');
    expect(kind(commands.lookup('only-dir', [], at({ PATH: '/c' })))).toBe('EACCES');
    expect(kind(commands.lookup('script', [], at({ PATH: '/b' })))).toBe('refusal');
    expect(kind(commands.lookup('bad', [], at({ PATH: '/b' })))).toBe('ENOENT');
    expect(kind(commands.lookup('./missing', [], at()))).toBe('ENOENT');
    // `#!/usr/bin/env tool`: env's own PATH search, the file as the program's argument.
    fs.loadFixture({ '/e/alias': '#!/usr/bin/env tool\n' });
    expect(commands.lookup('/e/alias', ['x'], at({ PATH: '/a:/b:/usr/local/bin' }))).toEqual({
      kind: 'node',
      argv: ['/b/tool', '/e/alias', 'x'],
    });
  });

  // Node 24.16.0 (dash): `exec('sh s.sh')` runs the script; rifty's sh names its gap, never 127.
  it('sh in the line is the executor again: a form it refuses fails loudly by name', async () => {
    const fs = new MemoryFsSync();
    fs.loadFixture({ '/p/s.sh': '#!/bin/sh\necho hi\n' });
    const commands = createShellChildCommands({ fileSystem: () => fs });
    for (const line of ['sh s.sh', '/bin/sh s.sh']) {
      const lookup = commands.lookup('sh', ['-c', line], at());
      if (lookup.kind !== 'program') throw new Error('expected a program');
      let err = '';
      const exit = await lookup.run({
        cwd: '/p',
        env: {},
        stdout: { write: () => {} },
        stderr: {
          write: (chunk) => {
            err += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
          },
        },
        programs: [],
        // As runtime-js's spawn: a refused lookup throws its error.
        spawn: async (file, argv) => {
          const found = commands.lookup(file, argv, at());
          if (found.kind === 'refusal') throw found.error;
          throw new Error(`unexpected ${found.kind}`);
        },
      });
      expect(exit).toEqual({ code: 1, signal: null });
      expect(err).toContain('child_process.sh.invocation');
    }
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
