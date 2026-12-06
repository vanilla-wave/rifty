// `node flags.cjs <turns>`: both classes by every open flag, over a file, no file and a directory.
// `<class> <flags> <target> => <events>; <the file after>`.
const fs = require('node:fs');
const turns = Number(process.argv[2] ?? 0);
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done());
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
const e2s = (e) =>
  `${e.code ?? e.name}${e.syscall ? `/${e.syscall}` : ''}${e.feature ? ` ${e.feature}` : ''}`;
const FLAGS = [
  undefined,
  null,
  'r',
  'r+',
  'w',
  'wx',
  'xw',
  'w+',
  'wx+',
  'a',
  'ax',
  'a+',
  'ax+',
  'rs',
  'rs+',
  'as',
  'as+',
  0,
  1,
  2,
  64,
  577,
  1025,
  'zz',
  '',
  -1,
  1.5,
  {},
];
let n = 0;
(async () => {
  for (const kind of ['ReadStream', 'WriteStream'])
    for (const flags of FLAGS)
      for (const target of ['file', 'none', 'directory']) {
        const p = `p${n++}`;
        if (target === 'file') fs.writeFileSync(p, 'abcdef');
        if (target === 'directory') fs.mkdirSync(p);
        const log = [];
        try {
          const s = new fs[kind](p, { flags });
          for (const e of ['open', 'ready', 'data', 'end', 'finish', 'close', 'error'])
            s.on(e, (a) =>
              log.push(e === 'error' ? `error ${e2s(a)}` : e === 'data' ? `data ${a}` : e),
            );
          if (kind === 'WriteStream') s.end('XY');
          await drained();
        } catch (e) {
          log.push(`threw ${e2s(e)}`);
        }
        const after = !fs.existsSync(p)
          ? 'absent'
          : fs.statSync(p).isDirectory()
            ? 'directory'
            : fs.readFileSync(p, 'utf8');
        console.log(`${kind} ${JSON.stringify(flags)} ${target} => ${log}; ${after}`);
      }
})();
