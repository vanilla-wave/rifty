# npm agents tree — original npm fixture

2026-12-11, Node v24.16.0 / npm 11.21.3. `tree/`: the agent packages at the versions npm 11.21.3
bundles — `@npmcli/agent` 4.0.2, `agent-base` 7.1.4, `http-proxy-agent` 7.0.2,
`https-proxy-agent` 7.0.6, `socks-proxy-agent` 8.0.5 — and their npm-authored v3 lock:

`npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org --cache <temporary-cache>`

`packages/*.tgz`: original responses from each lock `resolved` URL; never repacked or patched.
`provenance.json` records URL, version, SHA512 SRI and byte size; `src/npm-tree-files.ts` verifies
them against the lock. 11 tarballs, 1,019,288 bytes, all UTF-8 text.
