---
area: distribution
status: draft
title: Isolate host — guest code calls functions the host provides, the guest's only way out of the box
created: 2026-11-29
why: A guest can only compute over its files today; products embedding the isolate (agent tools, plugins, automations) need the guest to ask the host for work, and the user ruled out guest network — a host function is the one outbound path.
sources: [docs/public/trust-model.md, docs/public/compat/isolate-host.md, docs/backlog/distribution/reference/isolate-host-sandbox-lifecycle-probes/README.md]
code: [packages/isolate-host/src/index.ts]
---

## Question

What does a guest program observe, and what does the host promise, when the guest calls a function
the host provided?

User, 2026-11-29 (manager session), verbatim:

- on «Вызовы хоста из гостя — оформлять целью? Рекомендую да.» — «ок».
- on «Рекомендую: прямой сети нет никогда; обращения наружу — только как вызов функции хоста,
  который хост сам исполняет и проверяет.» — «Полностью согласен. Даже питаться не стоит. Мне
  кажется, это просто огромная дыра в безопасности.» («питаться» — voice input for «пытаться»,
  the manager's reading). Declined concept: `docs/adr/README.md` §Declined concepts.
- the frame: «изолейт это скорее про то, что мы дали коробочку с содержимом и разрешили в ней
  что-то делать, а не про то, что нужно чего-то накачать, установить, и вот это вот все.»

Today on main: the public API is `runCode`, `createSandbox`, `registerTemplate`
(`packages/isolate-host/src/index.ts`); the guest reaches the host only through rifty's own bridge
(output, timers, state); `fetch`, `WebSocket` and the network members are loud
`NotImplementedError`s (`docs/public/compat/isolate-host.md`, `docs/public/trust-model.md` §Isolate
host).

Open at FIT — the manager's list, no carrier prescribed:

- the guest-side shape (module or global, sync or promise). No Node program is its oracle; what
  parity can judge is the guest's behaviour around a call — errors, order against timers and I/O,
  exit or `process.exit()` with a call pending;
- what crosses the boundary: values only. The lifecycle probes showed an object of another realm in
  guest hands lets one run change the next
  (`docs/backlog/distribution/reference/isolate-host-sandbox-lifecycle-probes/README.md` §escape);
  size, depth and time limits; abort and `destroy` with a call in flight;
- accounting: a call's time against the run's deadline; work on the consumer's event loop;
- `runCode` and a sandbox's `exec`; a lost worker's call is rerun today (ADR-0563) — a host function
  with side effects makes a rerun observable;
- its place under `epics/isolate-host-agent-tools` (the tool set sits above the host; this sits
  below it).

Owner: the next manager pickup — the user said «ок» to fitting it; not started.

## Challenge

challenge: 2026-11-29 — the user's decision recorded; premise critic at FIT (README §Challenge)
