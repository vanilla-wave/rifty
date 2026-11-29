// Boundaries where a browser API meets the realm's AbortController/AbortSignal/EventTarget/Event
// (the (D) question; every variant runs it so today's line is beside D's). `al.url`: a same-origin URL.
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const err = (e) =>
  `${e?.code || e?.name}${e?.message ? `: ${String(e.message).slice(0, 90)}` : ''}`;
const isPage = typeof document !== 'undefined';
const scope = globalThis;
const tryLine = async (L, f) => {
  try {
    L.push(String(await f()));
  } catch (e) {
    L.push(`threw ${err(e)}`);
  }
};
const rows = [
  [
    'fetch(url) without a signal resolves',
    (L, al) => tryLine(L, async () => (await fetch(al.url)).status),
  ],
  [
    'fetch(url, {signal}) resolves',
    (L, al) =>
      tryLine(
        L,
        async () => (await fetch(al.url, { signal: new AbortController().signal })).status,
      ),
  ],
  [
    'fetch(url, {signal}), abort before the response',
    (L, al) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const p = fetch(al.url, { signal: ac.signal });
        ac.abort();
        await p;
        return 'resolved';
      }),
  ],
  [
    'fetch(url, {signal}) with an already aborted signal',
    (L, al) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        ac.abort();
        await fetch(al.url, { signal: ac.signal });
        return 'resolved';
      }),
  ],
  [
    'fetch(url, {signal}) aborted in flight with a custom reason',
    (L, al) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const reason = new Error('mine');
        const p = fetch(al.url, { signal: ac.signal });
        ac.abort(reason);
        try {
          await p;
          return 'resolved';
        } catch (e) {
          return `rejected same=${e === reason} ${e?.name}: ${e?.message}`;
        }
      }),
  ],
  [
    'fetch(url, {signal}) aborted after the headers, while reading the body',
    (L, al) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const res = await fetch(al.url, { signal: ac.signal });
        const p = res.text();
        ac.abort(new Error('mid'));
        try {
          await p;
          return 'body resolved';
        } catch (e) {
          return `body rejected ${e?.name}: ${e?.message}`;
        }
      }),
  ],
  [
    'fetch(url, {signal}) aborted after completion',
    (L, al) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const res = await fetch(al.url, { signal: ac.signal });
        await res.text();
        ac.abort();
        return `ok status=${res.status} aborted=${ac.signal.aborted}`;
      }),
  ],
  [
    'new Request(url, {signal}).signal instanceof AbortSignal',
    (L, al) =>
      tryLine(
        L,
        () =>
          new Request(al.url, { signal: new AbortController().signal }).signal instanceof
          AbortSignal,
      ),
  ],
  ...['MessagePort', 'BroadcastChannel', 'the global'].map((kind) => [
    `${kind} addEventListener(type, f, {signal}), then abort`,
    (L) =>
      tryLine(L, () => {
        const ac = new AbortController();
        let target;
        let close = () => {};
        if (kind === 'MessagePort') {
          const { port1 } = new MessageChannel();
          target = port1;
          close = () => port1.close();
        } else if (kind === 'BroadcastChannel') {
          const bc = new BroadcastChannel('al-probe-signal');
          target = bc;
          close = () => bc.close();
        } else target = scope;
        if (typeof target.addEventListener !== 'function') return 'no addEventListener';
        target.addEventListener('message', () => {}, { signal: ac.signal });
        ac.abort();
        close();
        return 'ok';
      }),
  ]),
  [
    'host targets instanceof EventTarget',
    (L) =>
      tryLine(L, () => {
        const { port1 } = new MessageChannel();
        const bc = new BroadcastChannel('al-probe');
        const out = [
          `port=${port1 instanceof EventTarget}`,
          `global=${scope instanceof EventTarget}`,
          `bc=${bc instanceof EventTarget}`,
          `signal=${new AbortController().signal instanceof EventTarget}`,
          `fetchSignal=${new Request('http://x/').signal instanceof EventTarget}`,
        ];
        if (isPage)
          out.push(
            `body=${document.body instanceof EventTarget}`,
            `xhr=${new XMLHttpRequest() instanceof EventTarget}`,
          );
        port1.close();
        bc.close();
        return out.join(' ');
      }),
  ],
  [
    'a host MessageEvent reaching a guest listener',
    (L) =>
      tryLine(L, async () => {
        const { port1, port2 } = new MessageChannel();
        const got = new Promise((r) => port1.addEventListener('message', r, { once: true }));
        port1.start();
        port2.postMessage('x');
        const e = await got;
        port1.close();
        return `Event=${e instanceof Event} MessageEvent=${e instanceof MessageEvent} data=${e.data}`;
      }),
  ],
  [
    'host target dispatchEvent(new Event) and new CustomEvent',
    (L) =>
      tryLine(L, () => {
        const { port1 } = new MessageChannel();
        const seen = [];
        port1.addEventListener('ping', (e) => seen.push(e.type));
        const a = port1.dispatchEvent(new Event('ping'));
        let b;
        try {
          b = (isPage ? document.body : scope).dispatchEvent(
            new CustomEvent('pong', { detail: 1 }),
          );
        } catch (e) {
          b = `threw ${err(e)}`;
        }
        port1.close();
        return `port=${a} seen=${seen.join('+')} global=${b}`;
      }),
  ],
  [
    'new EventTarget().dispatchEvent(host MessageEvent)',
    (L) =>
      tryLine(L, () => {
        const t = new EventTarget();
        let seen = false;
        t.addEventListener('message', () => {
          seen = true;
        });
        t.dispatchEvent(new MessageEvent('message', { data: 1 }));
        return `seen=${seen}`;
      }),
  ],
  [
    'new Worker(blob): instanceof EventTarget, its MessageEvent',
    (L) =>
      tryLine(L, async () => {
        if (typeof Worker !== 'function') return `Worker=${typeof Worker}`;
        const url = URL.createObjectURL(
          new Blob(["postMessage('hi')"], { type: 'text/javascript' }),
        );
        const w = new Worker(url);
        const e = await new Promise((r) => w.addEventListener('message', r, { once: true }));
        w.terminate();
        return `EventTarget=${w instanceof EventTarget} Event=${e instanceof Event} data=${e.data}`;
      }),
  ],
  [
    'structuredClone(signal)',
    (L) =>
      tryLine(L, () =>
        Object.prototype.toString.call(structuredClone(new AbortController().signal)),
      ),
  ],
  [
    'port.postMessage(signal)',
    (L) =>
      tryLine(L, async () => {
        const { port1, port2 } = new MessageChannel();
        const got = new Promise((r) => {
          port1.onmessage = (e) => r(Object.prototype.toString.call(e.data));
        });
        port2.postMessage(new AbortController().signal);
        const out = await Promise.race([got, settle(200).then(() => 'no message')]);
        port1.close();
        return out;
      }),
  ],
  [
    'AbortSignal.any / AbortSignal.timeout',
    (L) =>
      tryLine(L, async () => {
        if (typeof AbortSignal.any !== 'function') return `any=${typeof AbortSignal.any}`;
        const a = new AbortController();
        const s = AbortSignal.any([a.signal, AbortSignal.timeout(1000)]);
        a.abort();
        const t = AbortSignal.timeout(5);
        await settle(40);
        return `any aborted=${s.aborted} timeout reason=${t.reason?.name}`;
      }),
  ],
  [
    'AbortSignal.any([guest signal, fetch Request signal])',
    (L) =>
      tryLine(L, () => {
        if (typeof AbortSignal.any !== 'function') return `any=${typeof AbortSignal.any}`;
        const s = AbortSignal.any([new AbortController().signal, new Request('http://x/').signal]);
        return `ok aborted=${s.aborted}`;
      }),
  ],
  [
    'abort() reason',
    (L) =>
      tryLine(L, () => {
        const ac = new AbortController();
        ac.abort();
        const r = ac.signal.reason;
        return `DOMException=${r instanceof DOMException} name=${r.name} code=${r.code} message=${r.message}`;
      }),
  ],
  [
    'feature detection',
    (L) =>
      tryLine(L, () =>
        [
          `any=${typeof AbortSignal.any}`,
          `timeout=${typeof AbortSignal.timeout}`,
          `abort=${typeof AbortSignal.abort}`,
          `throwIfAborted=${typeof AbortSignal.prototype.throwIfAborted}`,
          `tag=${Object.prototype.toString.call(new AbortController().signal)}`,
          `ctorName=${new AbortController().signal.constructor.name}`,
          `srcElement=${'srcElement' in Event.prototype}`,
          `returnValue=${'returnValue' in Event.prototype}`,
          `composedPath=${typeof Event.prototype.composedPath}`,
          `Event.length=${Event.length}`,
          `NONE=${Event.NONE}`,
        ].join(' '),
      ),
  ],
  [
    'ReadableStream.pipeTo(ws, {signal})',
    (L) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const rs = new ReadableStream({ start() {} });
        const p = rs.pipeTo(new WritableStream(), { signal: ac.signal });
        ac.abort();
        try {
          await p;
          return 'resolved';
        } catch (e) {
          return `rejected ${e?.name}`;
        }
      }),
  ],
  [
    'stream.Readable.fromWeb(rs, {signal}) aborted',
    (L) =>
      tryLine(L, async () => {
        const { Readable } = require('node:stream');
        const ac = new AbortController();
        const r = Readable.fromWeb(new ReadableStream({ start() {} }), { signal: ac.signal });
        const p = new Promise((res) => r.on('error', (e) => res(`error ${e.code || e.name}`)));
        ac.abort();
        return Promise.race([p, settle(300).then(() => `no error destroyed=${r.destroyed}`)]);
      }),
  ],
  [
    'WebSocket error event reaching a guest listener',
    (L) =>
      tryLine(L, async () => {
        const ws = new WebSocket('ws://127.0.0.1:9/');
        const e = await new Promise((r) => ws.addEventListener('error', r, { once: true }));
        return `Event=${e instanceof Event} type=${e.type}`;
      }),
  ],
  [
    'rifty APIs taking a signal: timers/promises setTimeout, events.once',
    (L) =>
      tryLine(L, async () => {
        const ac = new AbortController();
        const tp = require('node:timers/promises').setTimeout(1000, 'v', { signal: ac.signal });
        const { EventEmitter, once } = require('node:events');
        const o = once(new EventEmitter(), 'x', { signal: ac.signal });
        ac.abort();
        const out = [];
        for (const p of [tp, o])
          out.push(
            await p.then(
              () => 'resolved',
              (e) => e.code || e.name,
            ),
          );
        return out.join('+');
      }),
  ],
  [
    'util.inspect(signal)',
    (L) =>
      tryLine(L, () =>
        require('node:util').inspect(new AbortController().signal).replace(/\s+/g, ' '),
      ),
  ],
];
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await Promise.race([fn(L, al), settle(5000).then(() => L.push('no settle in 5s'))]);
    } catch (e) {
      L.push(`threw ${err(e)}`);
    }
    await settle();
    al.out(`${name} => ${L.join(',')}`);
  }
};
