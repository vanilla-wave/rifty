const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.nextTick(
  function () {
    // biome-ignore lint/style/noArguments: the probe reads the tick callback's own arguments object
    log(`${arguments.length}:${[...arguments].join('/')}:${this === globalThis}`);
  },
  'x',
  2,
  undefined,
);
