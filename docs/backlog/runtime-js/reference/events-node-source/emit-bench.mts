// emit micro-benchmark: `npx tsx emit-bench.mts <path to an io event-emitter.ts>` prints ns/op
// medians (11 rounds after 3 warm-ups) for: emit to 1 listener, emit to 3 listeners, `once` + emit,
// and Node's own `events` for reference. Run each emitter in its own process.
const target = process.argv[2];
if (target === undefined) throw new Error('usage: emit-bench.mts <event-emitter.ts>|node');
const EventEmitter =
  target === 'node'
    ? (await import('node:events')).EventEmitter
    : (await import(target)).EventEmitter;

const noop = (): void => {};
const cases: Record<string, (n: number) => void> = {
  'emit, 1 listener': (n) => {
    const e = new EventEmitter();
    e.on('x', noop);
    for (let i = 0; i < n; i++) e.emit('x', i);
  },
  'emit, 3 listeners': (n) => {
    const e = new EventEmitter();
    e.on('x', noop).on('x', noop).on('x', noop);
    for (let i = 0; i < n; i++) e.emit('x', i);
  },
  'once + emit': (n) => {
    const e = new EventEmitter();
    for (let i = 0; i < n; i++) {
      e.once('x', noop);
      e.emit('x', i);
    }
  },
};
const N = 1_000_000;
const out: Record<string, number> = {};
for (const [name, run] of Object.entries(cases)) {
  for (let i = 0; i < 3; i++) run(N);
  const samples: number[] = [];
  for (let i = 0; i < 11; i++) {
    const t = process.hrtime.bigint();
    run(N);
    samples.push(Number(process.hrtime.bigint() - t) / N);
  }
  samples.sort((a, b) => a - b);
  out[name] = Math.round((samples[5] as number) * 10) / 10;
}
console.log(
  JSON.stringify({
    target: target === 'node' ? 'node' : 'rifty',
    node: process.version,
    nsPerOp: out,
  }),
);
