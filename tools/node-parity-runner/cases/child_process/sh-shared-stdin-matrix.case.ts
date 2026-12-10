import type { ParityCase } from '../../src/types.ts';

/**
 * `sh`'s children share its stdin (PR #729 review r7): bytes a child never reads stay for
 * the next command. First command × reader × when the parent writes; each cell shows what
 * the reader got. Every write is ordered by what the parent observes, never timed (a 200 ms
 * write raced rifty's first child under load):
 * - `at-once`: in the spawn's turn, before sh runs anything — the bytes wait in sh's stdin
 *   before the first command starts;
 * - `after-first`: on the line sh prints after the first command exited
 *   (`first; echo first-done; reader`, stdout: rifty's sh has no `>&2`) — before the reader starts;
 * - `after-reader` (reader `node echo.js` only): on the line echo.js prints before it listens —
 *   the reader is running.
 *
 * Declared gap (backlog runtime-js/sh-children-share-stdin, compat process.md row «`sh -c`,
 * `exec()`, `shell: true`»): bytes reaching sh's stdin from a `node` child's start until the
 * next command reads are lost — the live child takes a private copy, an exited child's pump
 * still holds a read. Those cells are pinned both ways: Node's answer and rifty's measured one
 * each print the same `declared` line; any other answer on either side (a fix included)
 * prints itself and reds.
 */
const FIRST = ['node noop.js', 'node -e 0', 'true'] as const;
const SECOND = ['cat', 'node echo.js'] as const;
const WRITES = ['at-once', 'after-first', 'after-reader'] as const;

const cells = FIRST.flatMap((first) =>
  SECOND.flatMap((second) =>
    WRITES.filter((write) => write !== 'after-reader' || second === 'node echo.js').map(
      (write) => ({ first, second, write }),
    ),
  ),
);
/** rifty loses the bytes where a `node` child ran first and the reader had not started. */
const declared = (cell: (typeof cells)[number]): boolean =>
  cell.first.startsWith('node') && cell.write !== 'after-reader';
const nodeChildren = (cell: (typeof cells)[number]): number =>
  [cell.first, cell.second].filter((command) => command.startsWith('node')).length;

export default {
  setup: {
    files: {
      'project/noop.js': '',
      'project/echo.js':
        "process.stdout.write('reading\\n');\nprocess.stdin.on('data', (c) => process.stdout.write(c));\n",
    },
  },
  cwd: '/project',
  kind: 'child-worker',
  expectedPhysicalWorkers: cells.reduce((sum, cell) => sum + nodeChildren(cell), 0),
  code: `
const cp = require('node:child_process');
const MARKS = { 'after-first': 'first-done\\n', 'after-reader': 'reading\\n' };
const cell = ({ first, second, write }) => new Promise((resolve) => {
  const child = cp.spawn('/bin/sh', ['-c', first + '; echo first-done; ' + second], { env: { PATH: process.env.PATH } });
  let out = '';
  let written = false;
  child.stdout.on('data', (c) => {
    out += c;
    if (!written && out.includes(MARKS[write])) {
      written = true;
      child.stdin.end('abc');
    }
  });
  child.stderr.on('data', (c) => { out += '[err]' + c; });
  child.on('close', (code) => resolve([code, out.replace('first-done\\n', '').replace('reading\\n', '')]));
  if (write === 'at-once') {
    written = true;
    child.stdin.end('abc');
  }
});
const NODE = JSON.stringify([0, 'abc']);
const RIFTY_DECLARED = JSON.stringify([0, '']);
(async () => {
  for (const c of ${JSON.stringify(cells.map((cell) => ({ ...cell, declared: declared(cell) })))}) {
    const got = JSON.stringify(await cell(c));
    const pinned = c.declared && got === (process.versions.rifty ? RIFTY_DECLARED : NODE);
    console.log(c.first + ' ; ' + c.second + ' / ' + c.write, pinned ? 'declared: node ' + NODE + ', rifty ' + RIFTY_DECLARED : got);
  }
})();
`,
} satisfies ParityCase;
