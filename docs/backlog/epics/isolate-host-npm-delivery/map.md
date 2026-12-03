# Map — isolate-host-npm-delivery

## Items

Seeded at FIT, when the user starts it (Decisions, 2026-11-25). Order: docs (README platforms +
upgrade rule) → end the release exclusion for the host (below) → the tag release → a CI check
installing from the registry.

Release exclusion (in place since 2026-12-03, user's decision via the manager thread: «exclude
`isolate-*` from the release filter until the isolate goal is ready»): the tag's filter carries
`--filter '!@riftydev/isolate-*'`, so a `v*` tag neither versions nor publishes the host or the
guest; drafts go by hand (`first-publish.sh --only … --tag next`). Kill condition: this goal is
started for release — then follow `docs/public/publishing.md` §Isolate packages «To end the
exclusion» (host only, or both if the guest's own publication is decided); `tools/checks/release-set.test.ts`
holds the excluded names and goes red on a partial removal.

## Open questions

- When to start — owner: user — «когда-нибудь попозже» (2026-11-25); the goal stays draft until then.

## Out of scope

- Windows support claims (prebuild exists, untested); building isolated-vm from source on other
  platforms.
- The consumer's outer boundary (uid, container, cgroup, secrets): README §Security, the
  consumer's duty.
