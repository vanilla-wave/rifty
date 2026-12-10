import type { ParityCase } from '../../src/types.ts';

/**
 * `sh`'s children share its stdin (PR #729 review r7): bytes a child never reads stay for
 * the next command. First command × reader × when the parent writes; each cell shows what
 * the reader got.
 *
 * Declared gap (backlog runtime-js/sh-children-share-stdin, compat process.md row «`sh -c`, `exec()`, `shell: true`»): a `node`
 * child of `sh` gets a private copy of sh's stdin, so the next command reads nothing. Those
 * cells are pinned both ways: Node's answer and rifty's measured one each print the same
 * `declared` line; any other answer on either side (a fix included) prints itself and reds.
 */
const FIRST = ['node noop.js', 'node -e 0', 'true'] as const;
const SECOND = ['cat', 'node echo.js'] as const;
const WRITE = ['at-once', 'late'] as const;
const NODE_CHILDREN =
  (FIRST.filter((f) => f.startsWith('node')).length * SECOND.length +
    FIRST.length * SECOND.filter((s) => s.startsWith('node')).length) *
  WRITE.length;

export default {
  setup: {
    files: {
      'project/noop.js': '',
      'project/echo.js': "process.stdin.on('data', (c) => process.stdout.write(c));\n",
    },
  },
  cwd: '/project',
  kind: 'child-worker',
  expectedPhysicalWorkers: NODE_CHILDREN,
  code: `
const cp = require('node:child_process');
const FIRST = ${JSON.stringify(FIRST)};
const SECOND = ${JSON.stringify(SECOND)};
const WRITE = ${JSON.stringify(WRITE)};
const cell = (first, second, write) => new Promise((resolve) => {
  const child = cp.spawn('/bin/sh', ['-c', first + '; ' + second], { env: { PATH: process.env.PATH } });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += '[err]' + c; });
  child.on('close', (code) => resolve([code, out]));
  if (write === 'at-once') child.stdin.end('abc');
  else setTimeout(() => child.stdin.end('abc'), 200);
});
const NODE = JSON.stringify([0, 'abc']);
const RIFTY_DECLARED = JSON.stringify([0, '']);
(async () => {
  for (const first of FIRST) for (const second of SECOND) for (const write of WRITE) {
    const got = JSON.stringify(await cell(first, second, write));
    const pinned = first.startsWith('node') && got === (process.versions.rifty ? RIFTY_DECLARED : NODE);
    console.log(first + ' ; ' + second + ' / ' + write, pinned ? 'declared: node ' + NODE + ', rifty ' + RIFTY_DECLARED : got);
  }
})();
`,
} satisfies ParityCase;
