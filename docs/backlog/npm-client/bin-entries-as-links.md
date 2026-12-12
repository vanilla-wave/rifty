---
area: npm-client
status: draft
title: npm-client writes `node_modules/.bin/<name>` as a launcher file; npm writes a symbolic link
created: 2026-12-09
why: The installed tree differs from real npm's on every `.bin` entry: `lstat` says file, not link, `readlink` throws `EINVAL`, the file holds `import('../<pkg>/<bin>')`, and the bin runs as an ES module import of its target, not as its target being main
sources: [ADR-0596, docs/public/compat/package-tooling.md]
code: [packages/npm-client/src/linker.ts]
---

## Context

npm 11 (bin-links `linkBins`) writes `node_modules/.bin/<name> -> ../<pkg>/<bin>` and
`chmod 0o755` on the target. npm-client (`linkInstallPackageBins`) writes a file
`#!/usr/bin/env node\nimport('../<pkg>/<bin>');` with mode 0o755 at that path. The VFS has real
links since ADR-0596, and runtime-js/shell already run a `.bin` link as npm leaves it (main
through the real path), so the shim is no longer forced — kept unchanged in PR #733 (manager
decision 2026-12-09: accepted, declared).

Observable today: `fs.lstatSync('node_modules/.bin/x').isSymbolicLink()` false (npm: true);
`readlink` `EINVAL`; `cat .bin/x` prints the shim; `process.argv[1]` is the `.bin` path and the
target loads by `import()` (npm: the target is the main module at its real path, `require.main`
set for a CJS bin). A real npm tree already has links and runs. pnpm shell launchers:
`shell/shell-script-support-surface`.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
