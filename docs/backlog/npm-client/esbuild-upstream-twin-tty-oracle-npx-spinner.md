---
area: npm-client
status: draft
title: The esbuild upstream twin's TTY oracle records native npx's progress spinner outside CI, so its text depends on the host's environment and speed
created: 2026-12-07
why: outside CI the oracle carries npm's spinner frames — always the closing one, more when the host is slow — which rifty's npx never draws, so a local run of the spec is red while rifty draws frames other than the host's; in CI npm's progress is off and the frames vanish
sources: [docs/backlog/distribution/chromium108-coi-browser-unit-reds.md, docs/backlog/npm-client/reference/esbuild-upstream-twin-refine-evidence-2026-10-16.md, https://github.com/rifty-labs/rifty/pull/663]
code: [tests/browser-unit/esbuild-upstream-twin.spec.ts]
---

## Context

Observed 2026-12-07, local COI browser-unit run at #663's head `27271b155` (Linux/WSL, Chrome for
Testing 148.0.7778.96, Node v24.16.0 first in PATH, npx 11.21.3; load average 1.62/5.16/5.30 by `uptime`
at 22:19, before the run; none read during it). Red: `esbuild-upstream-twin.spec.ts:107:5 › upstream twin
esbuild@{0.21.5,0.25.12,0.28.2}` at the `tty` assertion (line 272); the `esbuild-wasm` cases green.
Diff, last line of the CLI output only:

```
- ⠙\x1b[1G\x1b[0K      (Expected: the host's `script -q -e -c 'env -u NO_COLOR -u FORCE_COLOR npx --no-install esbuild src/index.ts --bundle'`)
+                      (Received: rifty's `npx esbuild src/index.ts --bundle` in the Workbench TTY)
```

Mechanism (npm 11.21.3 `lib/utils/display.js`, by reading; probes below): with progress on, npm draws
a spinner frame 200 ms after start and every 80 ms after; it hides the spinner while the child runs
and draws a frame again when the child ends, cleared on exit. Progress is off when npm sees CI
(`ci-info`), `TERM=dumb`, or stdout/stderr not a TTY.

Probes (fixture tgz `esbuild-wasm-0.25.12` unpacked as `node_modules/esbuild`, the spec's `nativeCli`
command line from that root):
- idle host (load 0.75): 10 of 10 runs end with `⠙\x1b[1G\x1b[0K`, about 650 ms each;
- `CI=` 5 of 5 carry it; `CI=true` 0 of 5; `GITHUB_ACTIONS=true` 0 of 5;
- a preload blocking npx's event loop 300 ms (a slow host): 2 of 2 runs also begin with
  `⠙\x1b[1G\x1b[0K` before the bundle (review probe, 2026-12-07).

So outside CI the oracle's text depends on the host twice: at least the closing frame always, more
when npx's start passes 200 ms or its exit trails the child by 80 ms (the latter by reading) — clock-dependent. In Actions (`CI` set) progress is off entirely and
neither appears — inferred from the probe, no CI log of the oracle read. The distribution item above
saw three reds of this spec on macOS ("TTY spinner frame `⠙` missing … cause unclassified"); that
this is their cause is inferred (macOS calls `script` another way, spec line 69).

flake-sentry: no issue for `esbuild-upstream-twin` (open or closed, 45 flake-sentry issues read
2026-12-07); no CI run was searched beyond those issues.

Dedup: no item for the twin's TTY oracle in `docs/backlog`; `traps.md` no match for `spinner`/
`esbuild-upstream-twin`; ADR §Declined concepts no match (2026-12-07). Related, not the same:
`npm-run-script-banner` (another npm terminal print rifty does not reproduce).

## Question

Which TTY text is the oracle? Native npx in a user's terminal (no `CI`) prints spinner frames, their
number set by the host's speed; rifty's npx prints none — a real, user-visible difference in a TTY
transcript. Fork: (a) the oracle runs npx with progress off everywhere (as Actions does), and the
missing frames are declared (compat, or the twin's evidence) as npm UI rifty does not draw; (b) the
oracle stays a user's terminal — then it has no fixed text, and the comparison needs a rule for the
frames whichever side draws them. Owner: npm-client (twin from #379). Trigger: the next PR that
touches browser-unit fixtures, or the next local red of this spec.
