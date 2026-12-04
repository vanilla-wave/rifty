import { describe, expect, it } from 'vitest';
import { MemoryVfs } from '../../vfs/src/index.ts';
import { decodeText } from './project-tools/files.ts';
import { standardTools, wrapTool } from './tools.ts';
import type { AgentFiles } from './types.ts';
import { hostError } from './workbench-host.ts';

// Pins the model-visible text of the project file tools (ADR-0434: prompt/bench stability).

function memoryFiles(
  vfs: MemoryVfs,
  hooks: {
    beforeChange?: (path: string) => Promise<void>;
    beforeList?: (path: string) => Promise<void>;
  } = {},
) {
  const files: AgentFiles = {
    async read(path) {
      // The in-repo hosts' decoding (`AgentFiles.read` non-text contract).
      return decodeText(await vfs.readFile(path));
    },
    list: async (path) => {
      await hooks.beforeList?.(path);
      return (await vfs.readdir(path)).map((entry) => ({
        path: `${path === '/' ? '' : path}/${entry.name}`,
        kind: entry.isDirectory ? ('dir' as const) : ('file' as const),
      }));
    },
    async change(path, transform) {
      await hooks.beforeChange?.(path);
      const next = transform((await vfs.exists(path)) ? await files.read(path) : null);
      if (next === null) await vfs.rm(path);
      else {
        await vfs.mkdir(path.slice(0, path.lastIndexOf('/')) || '/', { recursive: true });
        await vfs.writeFile(path, next);
      }
    },
  };
  return files;
}

async function project(
  entries: Record<string, string | Uint8Array>,
  hooks?: Parameters<typeof memoryFiles>[1],
) {
  const vfs = new MemoryVfs();
  for (const [path, content] of Object.entries(entries)) {
    await vfs.mkdir(path.slice(0, path.lastIndexOf('/')) || '/', { recursive: true });
    await vfs.writeFile(path, content);
  }
  const tools = standardTools('/work', { files: memoryFiles(vfs, hooks) }, () => {});
  // capped: through wrapTool (16 KiB cap + error rendering); raw: the tool's own text.
  const execute = async (name: string, args: Record<string, unknown>, capped: boolean) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    const value = await (capped ? wrapTool(tool) : tool).execute('id', args);
    return value.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
  };
  const run = (name: string, args: Record<string, unknown>) => execute(name, args, true);
  const raw = (name: string, args: Record<string, unknown>) => execute(name, args, false);
  return { vfs, run, raw };
}

const tree = {
  '/work/src/a.ts': 'export const a = 1;\n// TODO one\n',
  '/work/src/b.tsx': 'todo two\n',
  '/work/src/nested/c.ts': 'const c = "TODO";\n',
  '/work/.env': 'TODO=secret\n',
  '/work/.github/ci.ts': 'ci\n',
  '/work/node_modules/x/index.ts': 'TODO hidden\n',
  '/work/pkg/dist/out.ts': 'TODO hidden\n',
  '/work/pkg/.git/HEAD': 'TODO hidden\n',
  '/work/bin.dat': Uint8Array.of(84, 79, 68, 79, 0),
  '/work/latin1.txt': Uint8Array.of(84, 79, 68, 79, 0xff),
  '/work/README.md': 'Readme\r\nTODO crlf\r\n',
};

describe('project file tool text', () => {
  it('list_files', async () => {
    const { run } = await project(tree);
    expect(await run('list_files', { path: 'src' })).toMatchInlineSnapshot(`
      "src/a.ts
      src/b.tsx
      src/nested/
      src/nested/c.ts"
    `);
    expect(await run('list_files', {})).toMatchInlineSnapshot(`
      ".env
      .github/
      README.md
      bin.dat
      latin1.txt
      pkg/
      src/
      src/a.ts
      src/b.tsx
      src/nested/
      src/nested/c.ts
      .github/ci.ts"
    `);
  });

  // Review round 2 N3: a failed listing renders the host's own error, as on main.
  it('list_files host errors', async () => {
    const vfs = new MemoryVfs();
    await vfs.mkdir('/work/src', { recursive: true });
    await vfs.writeFile('/work/a.txt', 'a\n');
    const legacy = async (path: string) =>
      JSON.stringify(
        hostError(
          await vfs.readdir(path).then(
            () => undefined,
            (error: unknown) => error,
          ),
        ),
      );
    const { run } = await project({ '/work/a.txt': 'a\n', '/work/src/b.ts': 'b\n' });
    expect(await run('list_files', { path: 'a.txt/x' })).toBe(await legacy('/work/a.txt/x'));
    expect(await run('list_files', { path: 'missing' })).toBe(await legacy('/work/missing'));
    expect(await run('list_files', { path: 'a.txt' })).toBe(await legacy('/work/a.txt'));
    const denied = (path: string) =>
      Object.assign(new Error(`EACCES: permission denied, scandir '${path}'`), {
        code: 'EACCES',
        path,
      });
    const locked = await project(
      { '/work/src/b.ts': 'b\n' },
      {
        async beforeList(path) {
          if (path === '/work' || path === '/work/src') throw denied(path);
        },
      },
    );
    expect(await locked.run('list_files', { path: 'src' })).toBe(
      JSON.stringify(hostError(denied('/work/src'))),
    );
  });

  it('glob', async () => {
    const { run } = await project(tree);
    expect(await run('glob', { pattern: '**/*.ts' })).toMatchInlineSnapshot(`
      "src/a.ts
      src/nested/c.ts
      .github/ci.ts"
    `);
    expect(await run('glob', { pattern: '*' })).toMatchInlineSnapshot(`
      ".env
      README.md
      bin.dat
      latin1.txt"
    `);
    expect(await run('glob', { pattern: 'src/?.ts' })).toMatchInlineSnapshot(`"src/a.ts"`);
    expect(await run('glob', { pattern: '**' })).toMatchInlineSnapshot(`
      ".env
      README.md
      bin.dat
      latin1.txt
      src/a.ts
      src/b.tsx
      src/nested/c.ts
      .github/ci.ts"
    `);
    expect(await run('glob', { pattern: 'nothing' })).toBe('');
  });

  // Observed defect (#521): `{}`/`[]` were escaped as literals, so these matched nothing.
  it('glob braces and character classes', async () => {
    const { run } = await project(tree);
    expect(await run('glob', { pattern: 'src/**/*.{ts,tsx}' })).toBe(
      'src/a.ts\nsrc/b.tsx\nsrc/nested/c.ts',
    );
    expect(await run('glob', { pattern: 'src/[ab].ts*' })).toBe('src/a.ts\nsrc/b.tsx');
  });

  // Review №1 (manager): the description states the dialect and the literal-bracket form.
  it('glob description', () => {
    const glob = standardTools('/work', { files: memoryFiles(new MemoryVfs()) }, () => {}).find(
      (tool) => tool.name === 'glob',
    );
    expect(glob?.description).toBe(
      "Match project-relative file paths with Node's path.matchesGlob syntax: **, *, ?, {a,b}, [abc]; dot files match; node_modules/.git/dist excluded. Write a literal [ as [[], e.g. app/[[]slug[]]/page.tsx; braces around a comma always expand, so match such a name with ? in their place (?a,b?.ts).",
    );
  });

  it('read_file on a non-text file', async () => {
    const { run } = await project(tree);
    expect(await run('read_file', { path: 'bin.dat' })).toBe(
      '{"name":"Error","message":"Binary file is not supported by text tools"}',
    );
    // Before NonTextFileError the host threw the decoder's own error.
    let decoderError: unknown;
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.of(0xff));
    } catch (error) {
      decoderError = error;
    }
    expect(decoderError).toBeInstanceOf(TypeError);
    expect(await run('read_file', { path: 'latin1.txt' })).toBe(
      JSON.stringify(hostError(decoderError)),
    );
  });

  it('grep', async () => {
    const { run } = await project(tree);
    expect(await run('grep', { pattern: 'TODO' })).toMatchInlineSnapshot(`
      ".env:1: TODO=secret
      README.md:2: TODO crlf
      src/a.ts:2: // TODO one
      src/nested/c.ts:1: const c = "TODO";"
    `);
    expect(
      await run('grep', { pattern: 'todo', ignoreCase: true, path: 'src' }),
    ).toMatchInlineSnapshot(`
      "src/a.ts:2: // TODO one
      src/b.tsx:1: todo two
      src/nested/c.ts:1: const c = "TODO";"
    `);
    expect(await run('grep', { pattern: 'TODO', path: 'src/a.ts' })).toMatchInlineSnapshot(
      `"src/a.ts:2: // TODO one"`,
    );
    expect(await run('grep', { pattern: 'TODO', path: 'missing' })).toMatchInlineSnapshot(
      `"{"name":"Error","message":"Search path does not exist: /work/missing"}"`,
    );
    expect(await run('grep', { pattern: 'TODO', path: 'src/a.ts/x' })).toMatchInlineSnapshot(
      `"{"name":"Error","message":"Not a directory: /work/src/a.ts"}"`,
    );
    expect(await run('grep', { pattern: '(' })).toMatchInlineSnapshot(
      `"{"name":"SyntaxError","message":"Invalid regular expression: /(/: Unterminated group"}"`,
    );
    expect(await run('grep', { pattern: 'absent' })).toBe('');
  });

  it('caps', async () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 2100; index++) many[`/work/f${index}.txt`] = 'hit\n';
    const { raw: run } = await project(many);
    const listed = await run('list_files', {});
    expect(listed.split('\n')).toHaveLength(2001);
    expect(listed.split('\n').at(-1)).toBe('[listing capped at 2000 entries]');
    const globbed = await run('glob', { pattern: '*.txt' });
    expect(globbed.split('\n')).toHaveLength(2001);
    expect(globbed.split('\n').at(-1)).toBe('[search capped at 2000 entries]');
    const grepped = await run('grep', { pattern: 'hit' });
    expect(grepped.split('\n')).toHaveLength(501);
    expect(grepped.split('\n').slice(-2)).toMatchInlineSnapshot(`
      [
        "f1447.txt:1: hit",
        "[matches capped at 500]",
      ]
    `);
    const few: Record<string, string> = {};
    for (let index = 0; index < 2100; index++) few[`/work/f${index}.txt`] = index ? '' : 'hit\n';
    const sparse = await project(few);
    expect(await sparse.raw('grep', { pattern: 'hit' })).toMatchInlineSnapshot(`
      "f0.txt:1: hit
      [search capped at 2000 entries]"
    `);
  });

  it('apply_patch', async () => {
    const files = {
      '/work/a.txt': 'alpha\nbeta\ngamma\n',
      '/work/b.txt': 'one\ntwo\n',
      '/work/dup.txt': 'x\ny\nx\ny\n',
    };
    const { run, vfs } = await project(files);
    const patch = (body: string) => run('apply_patch', { patch: body });
    expect(
      await patch(
        '--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n alpha\n-beta\n+BETA\n gamma\n' +
          '--- /dev/null\n+++ b/new/c.txt\n@@ -0,0 +1 @@\n+created\n' +
          '--- a/b.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-one\n-two\n',
      ),
    ).toMatchInlineSnapshot(`
      "patched a.txt, new/c.txt, b.txt
      diagnostics: unavailable"
    `);
    expect(await vfs.readFileText('/work/a.txt')).toBe('alpha\nBETA\ngamma\n');
    expect(await vfs.readFileText('/work/new/c.txt')).toBe('created\n');
    expect(await vfs.exists('/work/b.txt')).toBe(false);
    expect(await patch('--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-nope\n+x\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: hunk @@ -1 +1 @@ does not match the current content of a.txt"}"`,
    );
    expect(
      await patch('--- a/dup.txt\n+++ b/dup.txt\n@@ -9,2 +9,2 @@\n x\n-y\n+z\n'),
    ).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: hunk @@ -9,2 +9,2 @@ matches 2 positions in dup.txt — ambiguous"}"`,
    );
    expect(
      await patch('--- a/gone.txt\n+++ b/gone.txt\n@@ -1 +1 @@\n-a\n+b\n'),
    ).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: gone.txt does not exist in the workspace"}"`,
    );
    expect(await patch('--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+a\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: cannot create a.txt — it already exists"}"`,
    );
    expect(await patch('not a diff')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: no file diffs found — expected a standard unified diff"}"`,
    );
    expect(await patch('--- a/a.txt\nnope')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: malformed patch — \\"--- a/a.txt\\" is not followed by a +++ line"}"`,
    );
    expect(
      await patch('--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n alpha\n'),
    ).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: hunk @@ -1,2 +1,2 @@ does not match the current content of a.txt"}"`,
    );
    expect(await patch('--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n?x\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: malformed patch — unexpected line \\"?x\\" inside hunk @@ -1 +1 @@"}"`,
    );
    expect(
      await patch('--- a/a.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-alpha\n'),
    ).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: deletion leaves unmentioned content in a.txt"}"`,
    );
    expect(await patch('--- /dev/null\n+++ b/n.txt\n@@ -1 +1 @@\n-a\n+b\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"apply_patch: hunk @@ -1 +1 @@ deletes/keeps lines in new file n.txt"}"`,
    );
    expect(
      await patch('--- a/a.txt/x\n+++ b/a.txt/x\n@@ -1 +1 @@\n-a\n+b\n'),
    ).toMatchInlineSnapshot(`"{"name":"Error","message":"Not a directory: /work/a.txt"}"`);
    expect(await patch('--- a/new\n+++ b/new\n@@ -1 +1 @@\n-a\n+b\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"Not a file: /work/new"}"`,
    );
    expect(await patch('--- a/../x\n+++ b/../x\n@@ -1 +1 @@\n-a\n+b\n')).toMatchInlineSnapshot(
      `"{"name":"Error","message":"File path escapes project root"}"`,
    );
    expect(await patch('GIT binary patch\n')).toMatchInlineSnapshot(
      `"{"name":"NotImplementedError","message":"Not implemented: agent.apply_patch.binary"}"`,
    );
  });

  // No hunk lost or misapplied, no miscounted edit dropped (ADR-0582 §3): each class through the
  // agent tool on a Memory VFS — the tool text names the rejection and nothing is written.
  describe('apply_patch loses or misapplies no hunk, drops no miscounted edit', () => {
    const start = { '/work/x.txt': 'a\nb\nc\nd\ne\nf\n', '/work/y.txt': 'p\n' };
    const two = (between: string) =>
      `--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n${between}@@ -5,2 +5,2 @@\n-e\n+E\n f\n`;
    const yP = '--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n';
    const error = (message: string) =>
      `{"name":"Error","message":${JSON.stringify(`apply_patch: malformed patch — ${message}`)}}`;
    const missing = (feature: string) =>
      `{"name":"NotImplementedError","message":"Not implemented: agent.apply_patch.${feature}"}`;
    const orphan = (hunk: string) =>
      error(
        `hunk "${hunk}" has no file header (--- / +++) right before it; the hunks of one file follow one another directly`,
      );

    it.each([
      [
        'an edit right after a hunk (counts smaller than the body)',
        `${yP}--- a/x.txt\n+++ b/x.txt\n@@ -2,1 +2,1 @@\n b\n-c\n+C\n d\n`,
        error(
          'line "-c" after hunk @@ -2,1 +2,1 @@ is outside its declared counts: fix the counts if it belongs to the hunk, or remove it',
        ),
      ],
      [
        'invalid hunk header',
        `${yP}${two('@@ invalid @@\n')}`,
        error('invalid hunk header "@@ invalid @@"'),
      ],
      ['a prose line between hunks', `${yP}${two('and then\n')}`, orphan('@@ -5,2 +5,2 @@')],
      ['a blank line between hunks', `${yP}${two('\n')}`, orphan('@@ -5,2 +5,2 @@')],
      [
        'a dropped header of the next file, a blank line in its place',
        `${yP}\n@@ -0,0 +1 @@\n+y\n`,
        orphan('@@ -0,0 +1 @@'),
      ],
      [
        'an edit behind a blank and a context line (undercount)',
        `${yP}\n q\n-r\n`,
        error(
          'line "-r" after hunk @@ -1 +1 @@ is outside its declared counts: fix the counts if it belongs to the hunk, or remove it',
        ),
      ],
      [
        'an edit after a blank line (undercount)',
        `${yP}\n-q\n`,
        error(
          'line "-q" after hunk @@ -1 +1 @@ is outside its declared counts: fix the counts if it belongs to the hunk, or remove it',
        ),
      ],
      [
        'hunk with no file header (after a diff line)',
        `${yP}${two('diff --git a/x.txt b/x.txt\n')}`,
        orphan('@@ -5,2 +5,2 @@'),
      ],
      [
        'a mangled header of the next file (never into the previous one)',
        `${yP}Now x.txt:\n---a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n`,
        orphan('@@ -1 +1 @@'),
      ],
      [
        'line in a git header that is no header',
        `${yP}diff --git a/x.txt b/x.txt\n+LOST\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n`,
        error('"+LOST" is not a git header line'),
      ],
      [
        'git header contradicting ---/+++',
        `${yP}diff --git a/x.txt b/x.txt\ndeleted file mode 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n`,
        error('"--- a/x.txt" contradicts "deleted file mode 100644"'),
      ],
      [
        'pure rename beside another diff, then a signature',
        `${yP}diff --git a/x.txt b/n.txt\nsimilarity index 100%\nrename from x.txt\nrename to n.txt\n-- \n2.50.1\n`,
        missing('rename'),
      ],
      [
        'empty new file beside another diff',
        `diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/y.txt b/y.txt\n${yP}`,
        missing('empty-file'),
      ],
      [
        'mode change beside another diff',
        `diff --git a/x.txt b/x.txt\nold mode 100644\nnew mode 100755\ndiff --git a/y.txt b/y.txt\n${yP}`,
        missing('mode'),
      ],
      [
        'pure copy beside another diff',
        `diff --git a/x.txt b/n.txt\nsimilarity index 100%\ncopy from x.txt\ncopy to n.txt\ndiff --git a/y.txt b/y.txt\n${yP}`,
        missing('copy'),
      ],
      [
        'a copy header after a blank line (round 6, B-C: the source must stay)',
        'diff --git a/y.txt b/n.txt\nsimilarity index 50%\n\ncopy from y.txt\ncopy to n.txt\n--- a/y.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-p\n+P\n',
        missing('copy'),
      ],
      [
        'a copy header after a prose line (round 6, B-C: the source must stay)',
        'diff --git a/y.txt b/n.txt\nsimilarity index 50%\nCopied:\ncopy from y.txt\ncopy to n.txt\n--- a/y.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-p\n+P\n',
        missing('copy'),
      ],
    ])('%s: rejected, nothing written', async (_name, body, text) => {
      const { run, vfs } = await project(start);
      expect(await run('apply_patch', { patch: body })).toBe(text);
      expect(await vfs.readFileText('/work/x.txt')).toBe(start['/work/x.txt']);
      expect(await vfs.readFileText('/work/y.txt')).toBe('p\n');
      expect(await vfs.exists('/work/n.txt')).toBe(false);
      expect(await vfs.exists('/work/e.txt')).toBe(false);
    });
  });

  // Review round 5 (F2): a path rifty cannot resolve does not fail the parse; main's parse error
  // comes first, with main's text.
  it('apply_patch reports a broken hunk before an unresolvable path, as main did', async () => {
    const { run } = await project({ '/work/a.txt': 'a\n' });
    const broken = (path: string) =>
      run('apply_patch', { patch: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n` });
    const counts =
      '{"name":"Error","message":"apply_patch: malformed patch — hunk @@ -1 +1 @@ body does not match its declared counts"}';
    expect(await broken('../x.txt')).toBe(counts);
    expect(await broken('x\0y.txt')).toBe(counts);
    expect(await broken('/etc/x.txt')).toBe(counts);
  });

  it('apply_patch keys two spellings of an unresolvable path as written, as main did', async () => {
    const { run } = await project({ '/work/a.txt': 'a\n' });
    const diff = (path: string) => `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+A\n`;
    expect(await run('apply_patch', { patch: diff('../x.txt') + diff('./../x.txt') })).toBe(
      '{"name":"Error","message":"File path escapes project root"}',
    );
  });

  it('apply_patch reports partial writes', async () => {
    let calls = 0;
    const host = await project(
      { '/work/a.txt': 'a\n', '/work/b.txt': 'b\n', '/work/c.txt': 'c\n' },
      {
        async beforeChange(path) {
          calls++;
          if (path === '/work/b.txt') await host.vfs.writeFile('/work/b.txt', 'edited\n');
          if (path === '/work/c.txt')
            throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        },
      },
    );
    const body =
      '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+A\n' +
      '--- a/b.txt\n+++ b/b.txt\n@@ -1 +1 @@\n-b\n+B\n';
    expect(await host.run('apply_patch', { patch: body })).toMatchInlineSnapshot(
      `"Patch failed after 1 file changes: {"name":"Error","message":"Patch file changed since validation: b.txt"}"`,
    );
    expect(await host.vfs.readFileText('/work/b.txt')).toBe('edited\n');
    await host.vfs.writeFile('/work/a.txt', 'a\n');
    expect(
      await host.run('apply_patch', {
        patch:
          '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+A\n' +
          '--- a/c.txt\n+++ b/c.txt\n@@ -1 +1 @@\n-c\n+C\n',
      }),
    ).toMatchInlineSnapshot(
      `"Patch failed after 1 file changes: {"name":"Error","message":"disk full","code":"ENOSPC"}"`,
    );
    expect(calls).toBe(4);
  });
});
