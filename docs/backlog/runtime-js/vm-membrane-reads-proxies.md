---
area: runtime-js
status: draft
title: A node:vm Proxy crossing to the host is read by the membrane — its traps run, a revoked one throws
created: 2026-12-09
why: "`vm.runInNewContext('new Proxy({}, { get() { throw … } })')` throws the trap's error and a revoked context Proxy throws `revoked proxy` at the return, where Node returns both untouched — a guest-visible throw, every host with the QuickJS vm engine"
sources: ["PR #730 review round 1 (2026-12-09)", docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/vm/membrane.ts]
---

## Context

Probe 2026-12-09, live Node v24.16.0 vs rifty parity-runner (in-process, QuickJS vm):

| program | Node | rifty |
|---|---|---|
| `vm.runInNewContext('(()=>{const r=Proxy.revocable({},{});r.revoke();return r.proxy})()')` | the proxy (`typeof` `object`) | throws `TypeError: revoked proxy` |
| `vm.runInNewContext('new Proxy({}, { get(){ throw new Error("trap") } })')` | the proxy | throws `Error: trap` |

The membrane classifies a guest value on its way out (array / function / object shape, then
`#wrapCached` records `isProxy`), and that classification reads the guest Proxy through QuickJS,
running its traps. Node hands the context's object to the caller without touching it. A Proxy that
stays inside the context is unaffected; `util.types.isProxy` of one that crosses reads `true`
(`util/types-is-proxy-vm`). Not measured: the no-COI rewrite engine (ADR-0383). The isolate guest
has no vm contexts. Compat process.md `util.types.isProxy(value)` names the difference. Neighbours
(same membrane, other shapes): `runtime-js/vm-membrane-percent-s-branch`,
`runtime-js/vm-quickjs-seed-readonly-and-brand`.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
