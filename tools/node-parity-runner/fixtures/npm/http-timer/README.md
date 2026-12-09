# http-timer tree — original npm fixture

2026-12-09, Node v24.16.0 / npm 11.21.3. `v4`: `@szmarczak/http-timer` 4.0.6 —
the version got 11.8.6 (`^4.0.5`) resolves — plus `defer-to-connect` 2.0.1.
Manifest + npm-authored v3 lock generated in an empty temporary directory:

`npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org --cache <temporary-cache>`

`packages/*.tgz`: original responses from each lock `resolved` URL; never
repacked or patched. `provenance.json` records URL, version, SHA512 SRI and
byte size; `src/npm-tree-files.ts` verifies them against the lock.
2 tarballs, 6,379 bytes, 10 files, all UTF-8 text.
