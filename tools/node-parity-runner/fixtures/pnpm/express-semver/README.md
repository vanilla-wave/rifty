# express-semver — pnpm-produced tree

2026-12-09, Node v24.16.0 / pnpm 12.23.0 (`node_modules/.modules.yaml`
`packageManager`), `nodeLinker: isolated`, default hoisting (`hoistPattern: *`).
`package.json` (express 4.21.2 + semver 7.7.2) installed in an empty directory;
`pnpm-lock.yaml` is pnpm's lock from that install.

- `layout.json`: the install as pnpm laid it out — each package's real directory
  (`node_modules/.pnpm/<name>@<version>/node_modules/<name>`) and every symlink
  under `node_modules` with its target verbatim (top-level, per-package sibling,
  `.pnpm/node_modules` hoisting links): 70 packages, 193 links.
  Not recorded: `.bin` dirs (pnpm writes sh shims holding host-absolute paths,
  not links), `.modules.yaml`, `.pnpm-workspace-state*.json`, `.pnpm/lock.yaml`.
- `packages/*.tgz`: original registry tarballs (`https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`),
  never repacked; each matches the lock's integrity. `provenance.json` records
  URL, SHA512 SRI, byte size; `src/pnpm-tree-files.ts` checks them against the
  lock before system `tar` unpacks each at its recorded directory.
  70 tarballs, 756,528 bytes, 649 files, all UTF-8 text, byte-identical to the
  pnpm-installed files (checked once at capture).

Regenerate: install `package.json` with pnpm in an empty directory, copy its
`pnpm-lock.yaml`, then
`npx tsx src/capture-pnpm-layout.ts <install-dir> fixtures/pnpm/express-semver/layout.json`
(from `tools/node-parity-runner`); fetch each layout package's tarball from the
URL above and record it in `provenance.json` only if its SRI equals the lock's.
