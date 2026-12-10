---
area: distribution
status: draft
title: Structured clone in the isolate guest (`structuredClone`, `worker_threads.markAsUncloneable`) — ceiling throwers no item owns, met at load by jsdom and html-to-docx and at first use by jose
created: 2026-12-09
why: Node 24 has `structuredClone` and `markAsUncloneable`; the isolate guest throws `NotImplementedError` for both, so jsdom 31 (176.6 M weekly), html-to-docx 2 and jose 6 (261.5 M weekly) stop; compat declares them ❌ but goal `isolate-guest-web-api` puts `structuredClone` out of scope with no owner
sources: [docs/backlog/distribution/reference/document-generator-probe/README.md, docs/public/compat/isolate-host.md, docs/backlog/epics/isolate-guest-web-api/map.md, docs/backlog/distribution/isolate-host-pdf-text-extraction.md]
code: [packages/isolate-guest/src/guest/web-shim.ts, packages/isolate-guest/src/guest/ceiling-threads.ts]
---

## Context

Measured 2026-12-09 (`main` 417c711b6, linux-x64, Node v24.16.0; sandbox `exec` vs `node <path>`):

- `console.log(JSON.stringify(structuredClone({ a: [1, { b: new Date(0) }] })))` — Node
  `{"a":[1,{"b":"1970-01-01T00:00:00.000Z"}]}`, guest exit 1 `NotImplementedError: Not implemented:
  isolate-host.structuredClone`.
- `require('node:worker_threads').markAsUncloneable({})` — Node returns, guest exit 1
  `NotImplementedError: … isolate-host.worker_threads.markAsUncloneable (no structured clone or
  transfer in the rifty isolate host (structuredClone, MessagePort absent), ADR-0557)`.

Consumers (document-generator probe, `reference/document-generator-probe/`):

- jsdom 31.0.1 — `require('jsdom')` stops in undici's `CacheStorage` constructor
  (`undici/lib/web/cache/cachestorage.js:20`, `markAsUncloneable`), loaded at undici's `index.js:179`.
  A reduced program replacing `markAsUncloneable` by a no-op (diagnostic route `past-jsdom`:
  parse, heading ids, `querySelectorAll`, `serialize`) equals Node; the full route's other calls
  (`insertAdjacentHTML`, `getComputedStyle`, `JSDOM.fragment`) are not measured past the stop.
- html-to-docx 2.0.0 — `structuredClone` at load (`dist/index.cjs:124`, `dist/index.mjs:101`). A
  reduced program supplying `structuredClone` as a JSON round trip (`past-html-to-docx`: the page,
  no image, header, footer or page numbers) writes a docx equal to Node's.
- jose 6.3.1 — in the constructor `new SignJWT(claims)` (`new JWTClaimsBuilder`,
  `lib/jwt_claims_set.js:130`); behind it `crypto.subtle` (`distribution/isolate-guest-crypto-subtle`).

Earlier consumer: pdfjs-dist 6.5.438 / unpdf (`distribution/isolate-host-pdf-text-extraction`
§table, "no unit"). Compat: `isolate-host.md` row "`structuredClone`, web streams, …" ❌ (its
successor named: `docs/ROADMAP.md` M14 direction E, the guest Web API shim — a direction, not an
item) and row "Child processes, worker threads" ❌ (lists `markAsUncloneable`). A ceiling by
ADR-0557 §5 (its list names `structuredClone`): lifting it amends that ADR. Not owned: goal
`isolate-guest-web-api` `map.md` §Out of scope and `epics/isolate-host-live-sandbox/map.md`
§Out of scope name it with no item. Dedup 2026-12-09: backlog titles/`code:`, goal maps, traps,
ADR §Declined concepts — no item owns structured clone in the isolate.

## Decisions

- 2026-12-10 — the user, in the manager thread 846de647 (recorded by the manager): «ок», to
  «`structuredClone` в isolate — делать? Он откроет jose, jsdom, html-to-docx (5 маршрутов из
  оставшихся семи), но сейчас вне записанной цели. Рекомендую делать, а `crypto.subtle` следом
  отдельно.» So this item is in work (`structuredClone` and `worker_threads.markAsUncloneable` in
  the isolate guest; ADR-0557 §5 amended by its PR); `crypto.subtle` follows as its own unit
  (`distribution/isolate-guest-crypto-subtle`).
