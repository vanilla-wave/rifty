# Changelog

- Child-fs v3 native golden also records `scenarioDigest` (asserted equal to the scenario identity), so any workload change — app files, vite config, overrides, lock — must re-record the native run; `rawOutputSelection` states that `rawOutput` keeps only the `✓` lines.
- Child-fs v3 seeds a real npm 11 lock (`child-fs/scenario-lock.json`) plus the `esbuild: 0.28.0` override, so the build graph no longer floats with live transitives (2026-11-27 `@babel/runtime` 7.29.16 moved 2180→2178); real-build lanes take their count from the committed native golden `child-fs/vite-7.3.6-node-golden-v3.json` (`npm ci` + `vite build`, 2192, lock sha256 asserted) via `childFsNativeTransformedModules()`. v2 evidence (no committed artifact) is not comparable; v1 stays valid.
- Child-fs v2 shares a visible pinned-icon override across real lanes; new evidence uses its new digest, historical v1 bytes/identity remain valid unchanged.
