/**
 * ADR-0594: an ES module entry still evaluating at a natural exit — rifty's warning text
 * and status against live `node main.mjs` (v24.16.0) over the same files. Positions,
 * lines and carets are V8's (`GetStalledTopLevelAwaitMessages`), never assumed.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { endUnsettledEntry, forgetEntryEvaluation } from '../builtins/entry-unsettled-await.ts';
import { importNodeMain } from '../builtins/node-entry-main.ts';
import { resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { createModuleLoader } from './loader.ts';

afterEach(() => {
  forgetEntryEvaluation();
  resetKeepalive();
});

const NEVER = 'new Promise(() => {})';
const ITERATOR = `const it = { [Symbol.asyncIterator]() { return { next: () => ${NEVER} }; } };`;
const LONG = `const s = '${'x'.repeat(1100)}'; await ${NEVER};`;

const ROWS: readonly { readonly name: string; readonly files: Record<string, string> }[] = [
  { name: 'entry', files: { 'main.mjs': `console.log('a'); await ${NEVER};` } },
  { name: 'dependency', files: { 'main.mjs': `import './d.mjs';`, 'd.mjs': `await ${NEVER};` } },
  {
    name: 'two dependencies, each reported',
    files: {
      'main.mjs': `import './a.mjs'; import './b.mjs';`,
      'a.mjs': `await ${NEVER};`,
      'b.mjs': `\n  await ${NEVER};`,
    },
  },
  {
    name: 'a dependency of a dependency',
    files: {
      'main.mjs': `import './a.mjs';`,
      'a.mjs': `import './b.mjs';`,
      'b.mjs': `await ${NEVER};`,
    },
  },
  {
    name: 'awaited import(): the entry, not the imported module',
    files: { 'main.mjs': `await import('./d.mjs');`, 'd.mjs': `await ${NEVER};` },
  },
  {
    name: 'nested await: the outer one',
    files: { 'main.mjs': `const f = () => ${NEVER}; await f(await 1);` },
  },
  { name: 'second await on a line', files: { 'main.mjs': `await null; await ${NEVER};` } },
  {
    name: 'tabs before the await',
    files: { 'main.mjs': `\tif (true) {\n\t\tawait ${NEVER};\n\t}\n` },
  },
  { name: 'non-ASCII before the await', files: { 'main.mjs': `const s = 'ééé'; await ${NEVER};` } },
  { name: 'await alone on its line', files: { 'main.mjs': `const x =\n  await\n    ${NEVER};\n` } },
  { name: 'hashbang', files: { 'main.mjs': `#!/usr/bin/env node\nawait ${NEVER};\n` } },
  {
    name: 'CRLF lines',
    files: { 'main.mjs': `const a = 1;\r\nconst b = 2;\r\n  await ${NEVER};\r\n` },
  },
  { name: 'U+2028 line', files: { 'main.mjs': `const a = 1;  await ${NEVER};` } },
  { name: 'past the underline buffer', files: { 'main.mjs': LONG } },
  {
    name: 'in parentheses and a ternary',
    files: { 'main.mjs': `const y = 1 + (await ${NEVER});\nconst z = y ? await 1 : 0;` },
  },
  { name: 'export default await', files: { 'main.mjs': `export default await ${NEVER};` } },
  {
    name: 'an imported binding and import.meta as the operand',
    files: {
      'main.mjs': `import { p } from './p.mjs'; await (import.meta.url, p);`,
      'p.mjs': `export const p = ${NEVER};`,
    },
  },
  {
    name: 'for await: an identifier',
    files: { 'main.mjs': `${ITERATOR} for await (const value of it) {}` },
  },
  {
    name: 'for await: a pattern',
    files: { 'main.mjs': `${ITERATOR} for await (const [a, b] of it) {}` },
  },
  {
    name: 'for await: a member target',
    files: { 'main.mjs': `${ITERATOR} const o = {}; for await (o.prop of it) {}` },
  },
  {
    name: 'for await: a computed member target',
    files: { 'main.mjs': `${ITERATOR} const o = {}; for await (o /* c */ [0] of it) {}` },
  },
  {
    name: 'for await: an object pattern',
    files: { 'main.mjs': `${ITERATOR} for await (let { a = 1, b } of it) {}` },
  },
  {
    name: 'for await: an assignment target in parentheses',
    files: { 'main.mjs': `${ITERATOR} let value; for await ((value) of it) {}` },
  },
  {
    name: 'for await: the target on its own line',
    files: { 'main.mjs': `${ITERATOR}\nfor await (const\n  value\n of it) {}` },
  },
  {
    name: 'for await over a parenthesized sequence',
    files: { 'main.mjs': `${ITERATOR} for await (const v of (0, it)) {}` },
  },
  {
    name: 'for await: next() again after an await in the body',
    files: {
      'main.mjs': `let n = 0; const it = { [Symbol.asyncIterator]() { return { next: () => n++ ? ${NEVER} : Promise.resolve({ done: false, value: 1 }) }; } };\nfor await (const x of it)\n  await x;\n`,
    },
  },
  {
    name: 'for await: labelled, continued by its label',
    files: { 'main.mjs': `${ITERATOR} a: b: for await (const v of it) { continue a; }` },
  },
  {
    name: 'for await: the statement of an if',
    files: { 'main.mjs': `${ITERATOR} if (it) for await (const v of it) {}\nelse 0;` },
  },
  {
    name: 'for await: stalled in its body',
    files: { 'main.mjs': `for await (const x of [1]) {\n  await ${NEVER};\n}\n` },
  },
  {
    name: 'class heritage and computed key',
    files: {
      'main.mjs': `class A extends (await Promise.resolve(Object)) { [await ${NEVER}]() {} }`,
    },
  },
  {
    name: 'a runtime global key on the line',
    files: { 'main.mjs': `const k = 'x'; globalThis[k] = 1; await ${NEVER};` },
  },
  {
    name: 'a cycle: the module suspended in its body',
    files: {
      'main.mjs': `import './a.mjs'; await 1;`,
      'a.mjs': `import './main.mjs'; await ${NEVER};`,
    },
  },
];

function nodeRun(files: Record<string, string>): { stderr: string; status: number | null } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rifty-unsettled-')));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const run = spawnSync(process.execPath, ['main.mjs'], { cwd: dir, encoding: 'utf8', env: {} });
    return {
      stderr: run.stderr.split(`file://${dir}/`).join('file:///<root>/'),
      status: run.status,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function riftyRun(
  files: Record<string, string>,
): Promise<{ stderr: string; status: number }> {
  const vfs = new MemoryFsSync();
  vfs.loadFixture(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [`/work/${path}`, text])),
  );
  const loader = createModuleLoader(vfs, { cwd: '/work' });
  const silent = console.log;
  console.log = () => {};
  try {
    void importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    console.log = silent;
  }
  let stderr = '';
  let code: unknown;
  endUnsettledEntry({
    readExitCode: () => code as number | undefined,
    writeExitCode: (value) => {
      code = value;
    },
    writeStderr: (text) => {
      stderr += text;
    },
  });
  return { stderr: stderr.split('file:///work/').join('file:///<root>/'), status: code as number };
}

describe('an unsettled ES module entry ends as node main.mjs', () => {
  for (const row of ROWS) {
    it(row.name, async () => {
      const node = nodeRun(row.files);
      expect(node.status, node.stderr).toBe(13);
      expect(await riftyRun(row.files)).toEqual(node);
    });
  }

  // The site is recorded beside the loop, never around its iterable: V8 names that text.
  for (const source of [
    'for await (const x of 5) {}',
    'const o = { a: 5 }; for await (const x of o.a) {}',
    'l: for await (const x of (0, {})) {}',
  ]) {
    it(`a for await over a non-iterable keeps V8's message: ${source}`, async () => {
      const node = /^TypeError: .*$/mu.exec(nodeRun({ 'main.mjs': source }).stderr)?.[0];
      const vfs = new MemoryFsSync();
      vfs.loadFixture({ '/work/main.mjs': source });
      const loader = createModuleLoader(vfs, { cwd: '/work' });
      const error = await importNodeMain(loader, '/work/main.mjs', '/work/main.mjs', () => {}).then(
        () => null,
        (reason: Error) => `${reason.name}: ${reason.message}`,
      );
      expect(node).toMatch(/is not async iterable$/u);
      expect(error).toBe(node);
    });
  }

  it('an exitCode set first is the status, with no warning', async () => {
    const files = { 'main.mjs': `process.exitCode = 2; await ${NEVER};` };
    expect(nodeRun(files)).toEqual({ stderr: '', status: 2 });
    const vfs = new MemoryFsSync();
    vfs.loadFixture({ '/work/main.mjs': `await ${NEVER};` });
    void importNodeMain(
      createModuleLoader(vfs, { cwd: '/work' }),
      '/work/main.mjs',
      '/work/main.mjs',
      () => {},
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    let stderr = '';
    let code: unknown = 2;
    endUnsettledEntry({
      readExitCode: () => code as number,
      writeExitCode: (value) => {
        code = value;
      },
      writeStderr: (text) => {
        stderr += text;
      },
    });
    expect({ stderr, status: code }).toEqual({ stderr: '', status: 2 });
  });
});
