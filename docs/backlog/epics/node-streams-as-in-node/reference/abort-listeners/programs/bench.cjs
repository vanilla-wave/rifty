// Cost per operation, ns (median of 5 runs of N each, after a warm-up run). Not compared with Node:
// recorded beside the load average (run.mjs). `al.sym` gives the core's options their symbols.
const N = 20000;
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const time = (fn) => {
  fn();
  const runs = [];
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    fn();
    runs.push(((performance.now() - t0) * 1e6) / N);
  }
  return Math.round(median(runs));
};
module.exports = async (al) => {
  const core = (extra) => (al.sym ? { ...extra, [al.sym.resist]: true } : extra);
  const f = () => {};
  al.out(
    `add+remove, plain => ${time(() => {
      const s = new AbortController().signal;
      for (let i = 0; i < N; i++) {
        s.addEventListener('abort', f);
        s.removeEventListener('abort', f);
      }
    })}`,
  );
  al.out(
    `add+remove, core options (once, resist) => ${time(() => {
      const s = new AbortController().signal;
      const o = core({ once: true });
      for (let i = 0; i < N; i++) {
        s.addEventListener('abort', f, o);
        s.removeEventListener('abort', f);
      }
    })}`,
  );
  al.out(
    `new controller, guest + core listener, abort() => ${time(() => {
      const o = core({ once: true });
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        ac.signal.addEventListener('abort', f);
        ac.signal.addEventListener('abort', () => {}, o);
        ac.abort();
      }
    })}`,
  );
  if (typeof document !== 'undefined')
    al.out(
      `page DOM element add+remove click => ${time(() => {
        const el = document.createElement('div');
        for (let i = 0; i < N; i++) {
          el.addEventListener('click', f);
          el.removeEventListener('click', f);
        }
      })}`,
    );
};
