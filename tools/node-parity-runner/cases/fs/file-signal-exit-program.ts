/**
 * `signal` at the process end: writes aborted in the tick they were called, then `process.exit()`.
 * Node never writes their data: what its open did races its pool at exit (v24.16.0, 300 runs at 16
 * parallel, load ~11: the four files `"" "old" "" "old"` 277, `h.txt` still `"old"` 17, all `"old"`
 * 6; sequentially 300/300 the first; an `'exit'` listener reading `e.txt`: `""` 230, `"old"` 70), so
 * each row prints whether the data landed — stable in Node: `written=false` 900/900 at 16 parallel
 * (load 6→15) and 300/300 sequential, both rows (PR #494) — and rifty's files are pinned beside it
 * (`FILE_SIGNAL_EXIT_RIFTY`: each submitted call's check runs at the end, the open alone). A child
 * (`FILE_SIGNAL_EXIT_CHILD`) and what its parent reads back; the same in an `'exit'` listener. The in-process runner cannot show it: it emits no `'exit'` and
 * its `process.exit()` ends the case, so nothing reads the files after (isolate `exec`/`runCode` and
 * Workbench/SDK `node-file-parity` rows carry it).
 */
export const FILE_SIGNAL_EXIT_FILES = ['f.txt', 'g.txt', 'h.txt', 'k.txt'] as const;

export const FILE_SIGNAL_EXIT_CHILD = `const fs = require('node:fs');
for (const f of ['f.txt', 'g.txt', 'h.txt', 'k.txt']) fs.writeFileSync(f, 'old');
const ac = new AbortController();
fs.writeFile('f.txt', 'new', { signal: ac.signal }, () => {});
fs.appendFile('g.txt', '+', { signal: ac.signal }, () => {});
fs.promises.writeFile('h.txt', 'new', { signal: ac.signal }).catch(() => {});
fs.promises.appendFile('k.txt', '+', { signal: ac.signal }).catch(() => {});
ac.abort();
process.exit(0);
`;

export const FILE_SIGNAL_EXIT_LISTENER = `const fs = require('node:fs');
fs.writeFileSync('e.txt', 'old');
const ac = new AbortController();
fs.writeFile('e.txt', 'new', { signal: ac.signal }, () => console.log('callback'));
process.on('exit', (code) => console.log('exit ' + code + ' written=' + fs.readFileSync('e.txt', 'utf8').includes('new')));
ac.abort();
process.exit(0);
`;

export const FILE_SIGNAL_EXIT_PARENT = `const { spawn } = require('node:child_process');
const fs = require('node:fs');
const child = spawn('node', ['child.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.resume();
child.stderr.resume();
child.on('close', (code) => {
  const files = ['f.txt', 'g.txt', 'h.txt', 'k.txt'].map((f) => f + ' written=' + /new|[+]/.test(fs.readFileSync(f, 'utf8')));
  console.log('child exit ' + code + ' ' + files.join(' '));
});
`;

/** Node v24.16.0, every run (and rifty). */
export const FILE_SIGNAL_EXIT_NODE = {
  listener: 'exit 0 written=false\n',
  parent:
    'child exit 0 f.txt written=false g.txt written=false h.txt written=false k.txt written=false\n',
} as const;

/** rifty's files after the end: each write's open alone (Node's majority outcome above). */
export const FILE_SIGNAL_EXIT_RIFTY = {
  'f.txt': '',
  'g.txt': 'old',
  'h.txt': '',
  'k.txt': 'old',
} as const;
