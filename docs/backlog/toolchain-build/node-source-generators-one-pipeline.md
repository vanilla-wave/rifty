---
area: toolchain-build
status: draft
title: Every pinned-Node-source generator runs on the shared steps and keeps Node's function names
created: 2026-11-26
why: generate-node-encoding.mjs repeats the steps node-sources.mjs holds for url-legacy, node-blob and node-streams, and node-blob's esbuild minifySyntax drops a named function expression's name
sources: [tools/publishing/node-sources.mjs, tools/publishing/generate-node-blob.mjs, tools/publishing/generate-node-encoding.mjs]
code: [tools/publishing/generate-node-encoding.mjs, tools/publishing/generate-node-blob.mjs]
---

## Context

PR #471 (stream core 8a) moved the pinned-source steps (CLI mode, sha256-pinned vendored reads,
upstream load checks, Node's LICENSE part, `--write`/`--check`) into `tools/publishing/node-sources.mjs`;
url-legacy and node-blob use it, outputs byte-identical. `generate-node-encoding.mjs` (PR #459,
merged after) has its own copies of those steps and a second upstream (@exodus/bytes).

Name loss, measured on PR #471's review: esbuild `minifySyntax` drops the name of a named function
expression (`Stream._uint8ArrayToBuffer = function _uint8ArrayToBuffer` → `""`, 9 functions in the
stream core) and its renamer renames a shadowed class (`HideStackFramesError2`); the stream core
now ships unminified. node-blob runs with `minifySyntax`: its one named function expression,
`converters.DOMString = function DOMString` (`internal/webidl.js:213`), is anonymous in
`node-blob.js` (`converters.DOMString=function(`); node-encoding has none in its vendored text;
url-legacy runs with `keepNames`. Not measured: whether a guest observes it (`webidl.converters` is
internal; a stack frame's name is).

Primordials (PR #471 review round 3, 2026-11-29, Node v24.16.0): the stream core's bindings now take
Node's own `lib/internal/per_context/primordials.js` (vendored, generated unedited, run at load;
ADR-0575 §2 note 2026-11-29) after three review rounds of plausible-but-wrong hand-built mutants. The
other Node-source units still hand-build theirs: url-legacy (`runtime-js/src/builtins/url-legacy/bindings.ts`),
node-blob (`isolate-guest/src/guest/node-blob/bindings.ts`), node-encoding, the event-target unit
(PR #472), `events` (PR #482). Measured for the file, unedited: builds in Node main realm and `vm`
(813–814 keys, ~1.2 ms), an `isolated-vm` isolate (813, 1.8 ms per fresh context, script compiled
once; warm `runCode('1')` 29 ms), Chromium 148 (825) and Chromium 108.0.5359.29 (777) page and
worker; 21 700 B raw / 5 141 B gzip. Question for this item: one shared `primordials` per realm for
every generated Node module (built once before guest code), and the hosts' load order that makes it so.

## Challenge

challenge: 2026-11-26 — finding capture; no premise critic (README §Challenge)
