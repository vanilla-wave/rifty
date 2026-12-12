# agent clients tree — original npm fixture

2026-12-11, Node v24.16.0 / npm 11.21.3. `tree/`: `axios` 1.13.2 and `node-fetch` 2.7.0 (CJS;
3.x cannot load in rifty, backlog `runtime-js/object-assign-global-nonliteral-load-time-false-positive`)
and their npm-authored v3 lock:

`npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org --cache <temporary-cache>`

`packages/*.tgz`: original responses from each lock `resolved` URL; never repacked or patched.
`provenance.json` records URL, version, SHA512 SRI and byte size; `src/npm-tree-files.ts` verifies
them against the lock. 27 tarballs, 895,819 bytes, all UTF-8 text.
