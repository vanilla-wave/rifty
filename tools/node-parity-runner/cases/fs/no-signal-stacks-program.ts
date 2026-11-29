/**
 * A call without a `signal` is main's: each of `readFile`/`writeFile`/`appendFile`, callback and
 * promise, by path and (callback reads) by fd, fails and prints its error's stack as function name +
 * file basename per frame (no paths, no positions: they differ between checkouts). Pinned per host to
 * main's output (`NO_SIGNAL_STACKS`): the same frames, the same names — a bundler-chosen name or a
 * frame of `fs-signal.ts` turns it red. Measured on origin/main `7c261c112` (PR #472, 2026-11-29).
 */
export const NO_SIGNAL_STACKS_PROGRAM = `const fs = require('node:fs');
const frames = (e) =>
  String(e.stack)
    .split('\\n')
    .slice(1)
    .map((l) => {
      const m = /^\\s*at (?:(.*?) \\()?(.*?)(?::\\d+)*\\)?$/.exec(l);
      if (!m) return '?';
      const file = m[2].split(/[\\\\/]/).pop();
      return (m[1] || '<anon>') + ' ' + file;
    })
    .filter((f) => !f.endsWith(' main.js') && !f.startsWith('node:'));
const rows = [
  ['readFile', (cb) => fs.readFile('missing.txt', cb)],
  ['readFile fd', (cb) => fs.readFile(1e6, cb)],
  ['writeFile', (cb) => fs.writeFile('no/f.txt', 'x', cb)],
  ['writeFile fd', (cb) => fs.writeFile(1e6, 'x', cb)],
  ['appendFile', (cb) => fs.appendFile('no/f.txt', 'x', cb)],
  ['promises.readFile', (cb) => fs.promises.readFile('missing.txt').then(() => cb(null), cb)],
  ['promises.writeFile', (cb) => fs.promises.writeFile('no/f.txt', 'x').then(() => cb(null), cb)],
  ['promises.appendFile', (cb) => fs.promises.appendFile('no/f.txt', 'x').then(() => cb(null), cb)],
  ['promises.readFile fd', (cb) => fs.promises.readFile(1e6).then(() => cb(null), cb)],
  ['promises.writeFile fd', (cb) => fs.promises.writeFile(1e6, 'x').then(() => cb(null), cb)],
];
(async () => {
  for (const [name, run] of rows) {
    const e = await new Promise((resolve) => run(resolve));
    console.log(name + ' ' + (e && e.code) + ': ' + frames(e).join(' | '));
  }
})();
`;

/** origin/main's output: in-process (`runInRifty`). */
export const NO_SIGNAL_STACKS_INPROC =
  'readFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | readFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\nreadFile fd EBADF: Module.fsError fs-errors.ts | getFd fs.ts | readSync fs.ts | readFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\nwriteFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts\nappendFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | openPreflight fs.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts\npromises.readFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | readFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\npromises.writeFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts\npromises.appendFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | openPreflight fs.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts\n';

/** origin/main's output: isolate guest (`runCode`). */
export const NO_SIGNAL_STACKS_ISOLATE =
  'readFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | readFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js\nreadFile fd EBADF: fsError rifty-isolate-guest.js | getFd rifty-isolate-guest.js | readSync rifty-isolate-guest.js | readFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js\nwriteFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js\nappendFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js\npromises.readFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | readFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js\npromises.writeFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js\npromises.appendFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js\n';
