---
area: runtime-js
status: draft
title: events.on() iterator lacks [Symbol.asyncDispose] below Chromium 127 because %AsyncIteratorPrototype% has no native asyncDispose
created: 2026-12-11
why: In owned worker realms below Chromium 127, rifty defines global Symbol.asyncDispose = Symbol.for('nodejs.asyncDispose') (Node v20.19 setupSymbolDisposePolyfill), but V8's %AsyncIteratorPrototype% lacks [Symbol.asyncDispose] until Chromium 127 (same as live Node v20.19.0), so downleveled await using over events.on() fails loudly.
user_story: As a guest program on Chromium 108–126 using await using with events.on(), I want the iterator to dispose as on Node 24, but today %AsyncIteratorPrototype%[Symbol.asyncDispose] is absent and downleveled await using throws loudly.
sources: [ADR-0469, ADR-0580, docs/public/compat/browsers.md, docs/public/compat/process.md]
code: [packages/io/src/events/generated/node-events.js, packages/runtime-js/src/internal/symbol-dispose-polyfill.ts, tests/browser-floor/guest-symbol-dispose-global.spec.ts]
---

## Context

- `packages/io/src/events/generated/node-events.js` (Node v24.16.0 `lib/events.js`) builds the
  `events.on()` async iterator with `ObjectSetPrototypeOf({ next, return, throw, [SymbolAsyncIterator], ... }, AsyncIteratorPrototype)`
  and relies on V8's `%AsyncIteratorPrototype%[Symbol.asyncDispose]` rather than defining an own
  disposer.
- Measured 2026-12-11 against live Node v24.16.0, live Node v20.19.0, real Chromium 108.0.5359.29,
  and Chromium 148.0.7778.96:
  - **Node v24.16.0** & **Chromium 148.0.7778.96**: `%AsyncIteratorPrototype%` carries native
    `[Symbol.asyncDispose]`; `typeof events.on(ee, 'ev')[Symbol.asyncDispose] === 'function'`;
    TypeScript 5.9.3 and esbuild 0.28.0 downleveled `await using` both dispose cleanly
    (`ee.listenerCount('ev') === 0`).
  - **Node v20.19.0** (`setupSymbolDisposePolyfill`): `Symbol.asyncDispose` is
    `Symbol.for('nodejs.asyncDispose')`, `%AsyncIteratorPrototype%` has only
    `[Symbol.asyncIterator]`, and `typeof events.on(ee, 'ev')[Symbol.asyncDispose] === 'undefined'`.
  - **Chromium 108.0.5359.29** (with rifty's owned-worker `installSymbolDisposePolyfill()`):
    matches Node v20.19.0 — `typeof events.on(ee, 'ev')[Symbol.asyncDispose] === 'undefined'`, and
    downleveled `await using` throws loudly:
    - TypeScript 5.9.3: `TypeError: Object not disposable.`
    - esbuild 0.28.0: `TypeError: Object not disposable`
- Pinned in `tests/browser-floor/guest-symbol-dispose-global.spec.ts` (`eventsOnIterHasFn: false`,
  `ts_eventsOn`, `esb_eventsOn`) and declared in `docs/public/compat/browsers.md` and
  `docs/public/compat/process.md`.
- Dedup: searched `docs/backlog/` (no existing item for `%AsyncIteratorPrototype%[Symbol.asyncDispose]`
  or `events.on()` asyncDispose below Chromium 127) and `docs/adr/README.md` §Declined concepts.

## Question

Should rifty keep `%AsyncIteratorPrototype%[Symbol.asyncDispose]` absent below Chromium 127
(matching Node v20.19.0's `setupSymbolDisposePolyfill` scope and failing loudly under `await using`),
or also polyfill `%AsyncIteratorPrototype%[Symbol.asyncDispose]` in owned worker realms (delegating
to `this.return()`) until the browser floor moves to Chromium >= 127?

## Challenge

challenge: 2026-12-11 — finding capture; no premise critic (README §Challenge)
