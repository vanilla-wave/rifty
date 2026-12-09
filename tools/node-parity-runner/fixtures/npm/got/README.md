# got 11 tree — original npm fixture

2026-12-09, Node v24.16.0 / npm 11.21.3. `tree/` holds a root manifest (`got` 11.8.6) and its
npm-authored v3 lock, generated in an empty temporary directory:

`npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org --cache <temporary-cache>`

`packages/*.tgz`: original responses from each lock `resolved` URL; never repacked or patched.
`provenance.json` records URL, version, SHA512 SRI and byte size; `src/npm-tree-files.ts` verifies
them against the lock before system `tar` extracts the archive for both runtimes. 31 tarballs,
708,227 bytes, 332 files, all UTF-8 text (`@types/node` is most of it: got 11 depends on
`@types/cacheable-request`, which depends on it).
