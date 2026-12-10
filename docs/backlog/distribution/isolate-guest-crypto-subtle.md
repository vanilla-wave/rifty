---
area: distribution
status: draft
title: "`crypto.subtle` (WebCrypto) in the isolate guest — a ceiling thrower no backlog item owns"
created: 2026-12-09
why: Node 24 has `crypto.subtle`; the isolate guest throws `isolate-host.crypto.subtle` at the first read, so a package that touches it at load stops; compat declares it ❌ but no goal or item carries it
sources: [docs/backlog/distribution/reference/isolate-library-probe/README.md, docs/public/compat/isolate-host.md, docs/backlog/epics/isolate-guest-web-api/map.md, docs/backlog/distribution/isolate-guest-ceiling-module-exports-silent.md, docs/backlog/runtime-js/crypto-sync-subset-expansion.md, docs/ROADMAP.md]
code: [packages/isolate-guest/src/guest/web-shim.ts]
---

## Context

Measured 2026-12-09 (main `d9d68ffab`, linux-x64, Node v24.16.0; sandbox `exec` vs `node <path>`):
`console.log(typeof globalThis.crypto.subtle.digest); crypto.subtle.digest('SHA-256', new
Uint8Array([1])).then(b => console.log(Buffer.from(b).toString('hex').slice(0, 16)))` — Node
`function`, `4bf5122f344554c5`, exit 0; guest exit 1, `NotImplementedError: Not implemented:
isolate-host.crypto.subtle (not available in the rifty isolate host, ADR-0557)` at the read.

Measured consumer: isolate library probe route `xlsx-browser` (exceljs 4.4.0 `dist/exceljs.min.js`,
the browser bundle) stops at `require` (`exceljs.min.js:22`, its bundled crypto-browserify pbkdf2
`default-encoding` reads `crypto.subtle`); Node writes the xlsx. Same stop since 2026-11-24. Weight:
low for that route (Node users take exceljs's main entry, `= Node`); not measured: libraries that
use WebCrypto for real (JWT/JOSE, hashing via `subtle.digest`).

Measured consumer 2026-12-09 (document-generator probe): jose 6.3.1 (261.5 M weekly, WebCrypto
only) — an HS256 JWT first stops in the constructor `new SignJWT(claims)` at `structuredClone`
(`distribution/isolate-guest-structured-clone`); with it supplied by the program (diagnostic route
`past-jose`) `.sign(secret)` stops at `crypto.subtle` in `lib/key.js:145` (`rawKey`, importing the
HMAC key). Measured: sign; verify not reached (by source it imports keys the same way). No other package of that probe that runs to its end
(itself or past its first stop) reaches it — nanoid 6, uuid 14, @noble/hashes 2 included
(`crypto.getRandomValues`/plain JS, `= Node`); @react-pdf/renderer's path past its stop is not
measured.

Compat: `isolate-host.md` row "`structuredClone`, web streams, … `crypto.subtle`" ❌, its successor
named as ROADMAP M14 direction E — a direction, not fitted, whose list does not name it. Not owned: goal `isolate-guest-web-api`
puts it out of scope (`map.md` §Out of scope) with no owner;
`distribution/isolate-guest-ceiling-module-exports-silent` owns only `require('crypto').subtle`
reading `undefined` (the export, not the API); `runtime-js/crypto-sync-subset-expansion` is the
sync `crypto` subset. Dedup 2026-12-09: backlog titles/`code:`, goal maps, traps, ADR §Declined
concepts — no match for WebCrypto in the isolate.

## Decisions

- 2026-12-10 — the user, in the manager thread 846de647 (recorded by the manager): «ок» to the
  manager's recommendation «…Рекомендую делать [`structuredClone`], а `crypto.subtle` следом
  отдельно.» — this item is the unit after `distribution/isolate-guest-structured-clone`.
