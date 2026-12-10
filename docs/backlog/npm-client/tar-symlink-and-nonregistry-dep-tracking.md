---
area: npm-client
status: draft
title: Installer non-registry dep-spec throws lack a backlog item enumerating the supported-install contract
created: 2026-06-13
why: The dependency-spec throws are documented in public package-tooling compat, but this item still owns the fuller supported-install contract.
user_story: As a developer installing a dep via `file:`/`workspace:`/`git+`, I want a clear statement of what npm-client supports, but today each just throws `NotImplementedError` with no documented contract telling me only registry semver/tag installs work
sources: [tools/agent-bench/reports/summaries/2026-10-15-eval-v18-corrected/README.md, ADR-0596]
code: [packages/npm-client/src/unpacker.ts, packages/npm-client/src/installer.ts, packages/npm-client/src/unpacker.test.ts, packages/npm-client/src/installer.test.ts]
---

## Context

Tar links (2026-12-09, ADR-0596 §7): a package tarball's link members (typeflag `1`/`2`) are dropped, as npm does (pacote 21.5.2 `lib/fetcher.js` tar filter `/Link$/` → false; `unpacker.test.ts`, npm 11 probe); a rifty-written container carries none and refuses one (`NotImplementedError('npm-client.tar.link')`, `unpacker.ts` `tarLinkRefused`). No tar-link gap remains here. installer-request.ts (assertRegistryDependencySpecs/assertRegistryOverrideTargets) throws 'npm-client.dependency-spec.<file|workspace|git|http-tarball>' for non-registry specs, including local paths (`.`, `..`, `../x`) and GitHub shorthand (`owner/repo`); package-tooling compat now has a public ❌ row for that ceiling. installer.ts readStringRecord throws 'npm-client.package-json.<field>' for nested/non-string entries. The remaining tracking gap is the broader supported-install contract. The lifecycle-script throw is already covered by postinstall-scripts.md.

2026-10-13: npm aliases resolved in ADR-0526; alias target/package path identities
proven against real npm localhost. Remaining non-registry ceilings unchanged.

## Options or Next

Keep this item as the fuller contract/backlog anchor: registry semver/tag and npm aliases (ADR-0526); deliberately unsupported set includes file:/link:/local paths, workspace:, git+/GitHub shorthand, http(s) tarball URLs, nested/non-string dep entries. Anchor TODO(backlog: npm-client/tar-symlink-and-nonregistry-dep-tracking) at the throw sites (slug kept for those markers). Exclude lifecycle scripts.

## Reversibility

REVERSIBLE — backlog item only; no public-API or ADR change. Implementing any spec later may be IRREVERSIBLE and need its own ADR, but tracking is reversible.
