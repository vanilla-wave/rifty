/**
 * A call without a `signal`: each of `readFile`/`writeFile`/`appendFile`, callback and promise, by
 * path and by fd, fails and prints its error's stack as function name + file basename per frame (no
 * paths, no positions: they differ between checkouts). Pinned per host (`NO_SIGNAL_STACKS_*`). Every
 * row is origin/main's (measured `d57f31f18`, PR #494, 2026-11-29) but four, where the body is now
 * Node's (one read body, with or without a signal — review round 3, R3-1): `readFile` and
 * `promises.readFile` of a missing path fail in their open (`openPreflight` from `before`, main:
 * inside `readFileSync`; so the `rejection-fs-enoent` fatal row's runtime frames too), and `promises.readFile`/`promises.writeFile` of a number are refused at the
 * call (`ERR_INVALID_ARG_TYPE`, as Node; main: `EBADF` / a code-less `TypeError`). A name's bundler
 * suffix prints as `#` (stable across builds); a frame that is neither main's nor Node's order, or a
 * new bundler-chosen name, turns it red.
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
      // A bundler's numeric suffix on a duplicate name (the isolate's \`invalidArgType4\`) as \`#\`.
      return (m[1] || '<anon>').replace(/(\\D)\\d+$/, '$1#') + ' ' + file;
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

/** In-process (`runInRifty`). */
export const NO_SIGNAL_STACKS_INPROC =
  'readFile ENOENT: Module.fsError fs-errors.ts | openPreflight fs.ts | <anon> fs.ts | Object.before fs-signal.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\nreadFile fd EBADF: Module.fsError fs-errors.ts | getFd fs.ts | readSync fs.ts | readFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\nwriteFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts\nwriteFile fd undefined: pathText fs-path.ts | pathToString fs-path.ts | Module.resolvePath fs-path.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts\nappendFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | openPreflight fs.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts\npromises.readFile ENOENT: Module.fsError fs-errors.ts | openPreflight fs.ts | <anon> fs.ts | Object.before fs-signal.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts | processImmediate timers\npromises.writeFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts | Immediate.<anonymous> timers.ts\npromises.appendFile ENOENT: fsError fs-errors.ts | toNodeFsError fs-errors.ts | Module.withSyscall fs-errors.ts | openPreflight fs.ts | writeFileImpl fs.ts | writeFileSync fs.ts | <anon> fs.ts | Immediate.<anonymous> fs-io-turn.ts | runImmediate timers.ts | runImmediateTurn timers.ts\npromises.readFile fd ERR_INVALID_ARG_TYPE: Module.invalidArgType node-received.ts | validatedPath fs-arguments.ts | Object.readFile fs-arguments.ts | <anon> fs.ts | Object.readFile fs.ts | new Promise <anonymous>\npromises.writeFile fd ERR_INVALID_ARG_TYPE: Module.invalidArgType node-received.ts | validatedPath fs-arguments.ts | Object.writeFile fs-arguments.ts | <anon> fs.ts | Object.writeFile fs.ts | new Promise <anonymous>\n';

/** Isolate guest (`runCode`). */
export const NO_SIGNAL_STACKS_ISOLATE =
  'readFile ENOENT: fsError rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Object.before rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js | fireTimer rifty-isolate-guest.js\nreadFile fd EBADF: fsError rifty-isolate-guest.js | getFd rifty-isolate-guest.js | readSync rifty-isolate-guest.js | readFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js\nwriteFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js\nwriteFile fd undefined: pathText rifty-isolate-guest.js | pathToString rifty-isolate-guest.js | resolvePath rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js\nappendFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js\npromises.readFile ENOENT: fsError rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Object.before rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | HostTimer._onTimeout rifty-isolate-guest.js | fireTimer rifty-isolate-guest.js\npromises.writeFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js | <anon> rifty-isolate-guest.js\npromises.appendFile ENOENT: fsError rifty-isolate-guest.js | toNodeFsError rifty-isolate-guest.js | withSyscall rifty-isolate-guest.js | openPreflight rifty-isolate-guest.js | writeFileImpl rifty-isolate-guest.js | writeFileSync rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Immediate.<anonymous> rifty-isolate-guest.js | runImmediate rifty-isolate-guest.js | runImmediateTurn rifty-isolate-guest.js\npromises.readFile fd ERR_INVALID_ARG_TYPE: invalidArgType# rifty-isolate-guest.js | validatedPath rifty-isolate-guest.js | Object.readFile rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Object.readFile rifty-isolate-guest.js | eval [eval] | e [eval] | new Promise <anonymous> | eval [eval]\npromises.writeFile fd ERR_INVALID_ARG_TYPE: invalidArgType# rifty-isolate-guest.js | validatedPath rifty-isolate-guest.js | Object.writeFile rifty-isolate-guest.js | <anon> rifty-isolate-guest.js | Object.writeFile rifty-isolate-guest.js | rows [eval] | e [eval] | new Promise <anonymous> | eval [eval]\n';
