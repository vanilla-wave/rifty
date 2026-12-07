---
area: npm-client
status: draft
title: Where may a lock entry's `resolved` point, and does an integrity mismatch earn npm's one re-fetch?
created: 2026-12-07
why: A lockfile is user-supplied input, and every lock pin (ordinary, and since ADR-0547 2026-12-07 the shadow-substituted one too) is fetched from its `resolved` URL as-is. Rifty has no rule of its own for that origin, and on an integrity mismatch it fetches once while npm 11 fetches twice.
sources: [docs/backlog/npm-client/reference/npm-11-cold-cache-lock-replay-probe.mjs, docs/backlog/npm-client/reference/npm-11-cold-cache-lock-replay-probe-output.json, docs/adr/distribution/0547-frozen-prepared-dependency-snapshots.md, docs/adr/toolchain-build/0586-gate-lanes-install-from-committed-lockfiles-no-stored-registry-answers.md]
code:
  - packages/npm-client/src/fetch-and-unpack.ts
  - packages/npm-client/src/registry.ts
  - packages/npm-client/src/internal/shadow/substitution.ts
  - packages/workbench/src/glue/registry-fetch.ts
  - packages/io/src/host-fetch.ts
---

## Context

Observed 2026-12-07 (CI-throughput, shadow-pin cold-cache fetch PR; facts, from code and runs):

- **One path for every lock pin.** A lock entry's `resolved` goes as-is through
  `fetchCtx.getTarball(resolved)` → `RegistryClient.getTarball`. There is no origin
  check, and integrity is checked before anything is cached
  (`fetch-and-unpack.ts` `verifyAndCache`). Since ADR-0547 §Decisions 2026-12-07, a
  shadow-substituted pin on a cold cache takes the same path. The manager declined a
  shadow-only origin rule: the lock's author already chooses the installed code, and an
  ordinary pin in the same lock reaches any origin. Carrier: the "foreign `resolved`" row of
  `installer-sass-embedded-substitution.contract.test.ts`.
- **Who makes the request.**
  - A foreign origin is fetched by the browser directly (`fetchHost`). The request is
    CORS-bound: it is what any page can do.
  - `https://registry.npmjs.org/<rest>` is rewritten by `proxiedRegistryFetch` to
    `<proxy>/npm-registry/<rest>`. Production proxies (Netlify `_redirects` splat, Caddy
    `handle_path` + fixed `reverse_proxy`) are host-fixed.
  - The dev/preview/Node-test `/npm-registry` route (`tools/registry/src/registry-route.ts`)
    could be steered to an arbitrary host by such a path in live mode. That was a defect on
    main, fixed by rifty-labs/rifty PR #643 (merged 2026-12-07, ab2993243; target confined to the
    upstream, `410 refused-escape`). It is not part of this question.
- **npm 11.21.3** (probe above, loopback registries, empty `--cache`, `ci` and `install`):
  - It fetches a foreign `resolved` as-is.
  - `registry.npmjs.org` in `resolved` is fetched from the configured registry
    (replace-registry-host default).
  - On an integrity mismatch or a non-tarball body it GETs twice, then fails `EINTEGRITY`,
    with the cache empty. Rifty GETs once, then `EINTEGRITY`, on both paths.

## Question

1. **owner: user** — should rifty restrict the origins a lock's `resolved` may name, for
   ordinary and substituted pins together? Options:
   - (a) no, as npm;
   - (b) only the configured registry and the upstream it proxies, with a loud refusal
     naming the origin (stricter than npm: a lock written under another registry
     configuration is refused).
2. **owner: user** — should an `EINTEGRITY` on a fetched tarball re-fetch once, as npm does,
   on both paths? Today it does not: one GET, then a loud `EINTEGRITY` (the probe's recorded
   divergence).

Owner: npm-client. Trigger: a support report of a lock with a foreign `resolved`, a decision
on hosted multi-tenant installs, or a flaky mirror producing transient integrity failures.
