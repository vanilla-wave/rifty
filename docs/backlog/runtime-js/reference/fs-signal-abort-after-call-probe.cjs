// fs `signal`: an abort after the call, Node v24.16.0 (PR #472, 2026-11-29). Each of 300 runs in its
// own dir, 16 in parallel:
//   for i in $(seq 1 300); do mkdir -p d$i; done
//   seq 1 300 | xargs -P 16 -I{} sh -c "cd d{} && node <this file> > out.txt"; cat d*/out.txt | sort | uniq -c
// Measured (flags: writeFile's default `w`, appendFile's default `a`): tick, micro, immediate — every
// API 300/300 `ABORT_ERR`; writes leave `w` "" and `a` "old"; reads "old" untouched. timeout0 races:
// ok 284 (writeFile), 289 (appendFile), 290 (p.writeFile), 292 (p.appendFile), 265 (readFile),
// 260 (p.readFile) of 300, else `ABORT_ERR` with nothing written. Each row is called from an fs
// completion (after an await); the first from the main module, an immediate abort races there: the
// isolate pin's program without its leading `await fs.promises.stat('.')` gave callback `writeFile`
// `ok "new"` 115/300 (the others 300/300 `ABORT_ERR`).
const fs = require('node:fs');
const { setImmediate, setTimeout } = require('node:timers');
const out = [];
const apis = [
  ['writeFile', (p, o, d) => fs.writeFile(p, 'new', o, d)],
  ['appendFile', (p, o, d) => fs.appendFile(p, '+', o, d)],
  ['p.writeFile', (p, o, d) => fs.promises.writeFile(p, 'new', o).then(() => d(null), d)],
  ['p.appendFile', (p, o, d) => fs.promises.appendFile(p, '+', o).then(() => d(null), d)],
  ['readFile', (p, o, d) => fs.readFile(p, o, (e, v) => d(e, v))],
  ['p.readFile', (p, o, d) => fs.promises.readFile(p, o).then((v) => d(null, v), d)],
];
const whens = [
  ['tick', (ac) => ac.abort()],
  ['micro', (ac) => queueMicrotask(() => ac.abort())],
  ['immediate', (ac) => setImmediate(() => ac.abort())],
  ['timeout0', (ac) => setTimeout(() => ac.abort(), 0)],
];
(async () => {
  for (const [name, run] of apis)
    for (const [when, sch] of whens) {
      const p = `${name}-${when}.txt`;
      fs.writeFileSync(p, 'old');
      const ac = new AbortController();
      const r = await new Promise((res) => {
        run(p, { encoding: 'utf8', signal: ac.signal }, (e, v) =>
          res(e ? e.code : `ok${v === undefined ? '' : `:${v}`}`),
        );
        sch(ac);
      });
      out.push(`${name} ${when}: ${r} file=${JSON.stringify(fs.readFileSync(p, 'utf8'))}`);
    }
  console.log(out.join('\n'));
})();
