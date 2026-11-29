// rifty's own `events` abort listeners (the node-file rows `events-add-abort-listener-stop-propagation`,
// `events-once-signal-stop-propagation`, owner this item): C and D bind the variant's resist symbol
// into io (`bindNodeEventTargetSymbols`, as the isolate does), A/B/today leave io's plain listener.
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const rows = [
  [
    'events.addAbortListener after a stopping listener',
    (L) => {
      const { addAbortListener } = require('node:events');
      const ac = new AbortController();
      ac.signal.addEventListener('abort', (e) => {
        L.push('first: stop');
        e.stopImmediatePropagation();
      });
      addAbortListener(ac.signal, () => L.push('addAbortListener: ran'));
      ac.signal.addEventListener('abort', () => L.push('later: ran'));
      ac.abort();
    },
  ],
  [
    'events.once(ee, x, {signal}) after a stopping listener',
    async (L) => {
      const { EventEmitter, once } = require('node:events');
      const ee = new EventEmitter();
      const ac = new AbortController();
      ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
      const p = once(ee, 'x', { signal: ac.signal }).then(
        (args) => `resolved ${JSON.stringify(args)}`,
        (error) => `rejected ${error.code}`,
      );
      ac.abort();
      setTimeout(() => ee.emit('x', 'late'), 10);
      L.push(await p);
    },
  ],
];
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await fn(L, al);
    } catch (e) {
      L.push(`threw ${e.code || e.name}: ${e.message}`);
    }
    await settle();
    al.out(`${name} => ${L.join(',')}`);
  }
};
