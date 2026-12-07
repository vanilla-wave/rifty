---
area: service-worker
status: draft
title: Decide what a playground navigation gets when a deployed sw.js update replaces the controller mid-load
created: 2026-12-07
why: every `sw.js` update still runs `skipWaiting` + `clients.claim` under loading pages; #627's dead boot (`net::ERR_FAILED` on the first entry subresources) is suspected, not proven, to come from that window, and nothing records what a user's navigation in it gets
user_story: As a returning playground user, I want a reload or link during a rifty deploy to boot, but today a navigation that meets the new worker's claim may get its entry fetch failed (#627, unproven) and now ends in the boot alert + Reload instead
sources: [https://github.com/rifty-labs/rifty/issues/627, https://github.com/rifty-labs/rifty/pull/630]
code: [packages/service-worker/src/sw.ts, apps/playground/src/boot.ts, apps/playground/index.html]
---

## Question

When a deployed `sw.js` update activates (`skipWaiting` + `clients.claim`,
`packages/service-worker/src/sw.ts:17-23`) while a page navigates, can the
navigation's subresources fail, and if so what must the user get — and does the
update need to wait for clients instead of claiming? No carrier chosen.

## Context

- #630 removed the per-load churn (page registered `module`, Workbench
  `classic` → type change = update → 2 new versions per load; 4 over cold
  load + reload where 1 is right). The window remains on every real `sw.js`
  byte change. #630's own deploy is one: the bundle changes esm → iife bytes,
  so returning users get one update (via soft update; when Chromium runs it —
  boot or mid-session — unverified), then stable.
- Sightings (both `e2e-deploy` in `merge_group`, both on pre-#630 code): the
  dev-served hosted lane (#627, run 47756082217); and 2026-12-07 the BUILT lane
  (`vite preview`, `tests/e2e/koa-api.spec.ts`, run 47767823945, job
  146459160347), attempt and retry. Retry trace: worker `activated` at
  +0.33–0.34 s, deep link at +0.34 s, document 200, font 200, 1 ms later the
  three entry assets `net::ERR_FAILED`; nothing after. Causation unchanged:
  not proven.
- #630 makes a failed entry fetch visible (`#rf-boot` alert + Reload); a hang
  without a fetch error still shows only the skeleton, no error.
- Probe (throwaway `t3/probe-627`, run 47764413407, deleted; probe head
  `eca8de91`, `tests/probe627/probe.spec.ts`): 6 jobs × 30 fresh browsers,
  spec's opening sequence, plus a `regState()` evaluate between the controller
  wait and B's `goto` (#627's trace gap there: 20 ms), a fresh browser per
  iteration, net-log + verbose SW logging; CPUs EPYC 7763 ×2, 9V74 ×3, 9V45 ×1.
  Two registration-state samples per iteration: before B's navigation, and
  after B's `goto` + entry load. Raw counts only; neither sample orders a
  claim against B's fetches.
  - spec-order on main: 0/60 hits; 3–5 SW versions/iteration. Pre-B: an
    update in flight (installing/waiting/activating) in 7/60. Post-entry: a
    `waiting` version in 39/60; active `activating` 28/60, controller
    `activating` 27/60, controller `null` 1/60 (that row pre-B: active and
    controller `activating`). All 60 loaded.
  - wait-for-boot on main: 0/60; 4–5 versions.
  - "single type": 0/60; always 1 version. It patched Workbench to register
    `module` (SW still ESM) — the reverse of #630's classic/IIFE; no probe row
    ran #630's code.
- Not measured: claim timing relative to B's subresource dispatch. Local
  held-seam probes (listed in #630's body) covered replacement before commit
  and after commit before body, all loaded; none held a claim while B's
  subresources were in flight. Whether a claim in that window suffices for
  `ERR_FAILED` is untested.
- INFERRED, not observed: the subresource is dispatched to a redundant
  controller; browser-side `EnsureControllerServiceWorker` drops it when the
  client has no controller → reconnect fails twice → `net::ERR_FAILED`
  "Disconnected before completed". No artifact (trace/log) shows this path.

## Reachability

Own-product, no user-action repro: 0/180 probe hits. A recurrence after #630
still ends as the 150 s timeout in `openPresetForLane` (helper unchanged); it
yields the trace and the page snapshot with the alert's failed URL. No CDP
SW-version capture runs in the hosted lane: the worker's state at that sighting
is read from the console's `[rifty/service-worker] state -> …` lines and the
trace's `sw.js` fetches. Read them before proposing a repair.

Owner: service-worker. Trigger: a recurrence of #627 (alert in an
`e2e-deploy` candidate) or SW update-policy work. Dedup: no backlog/traps row
on a navigation's subresources across a claim (searched `skipWaiting`,
`claim`, `controller`). Related, not duplicates: ADR-0031 (version skew after
`skipWaiting`), ADR-0271 and ADR-0409 (controller replacement via
`controllerchange`).
