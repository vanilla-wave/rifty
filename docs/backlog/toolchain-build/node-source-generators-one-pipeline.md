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

## Unit E (PR #482): the shared object starts in `@riftydev/io`

Manager decision, 2026-11-29 (PR #482 review round 1, B1): unit E builds Node's own
`lib/internal/per_context/primordials.js` (v24.16.0, sha256
`6c9fc969aabdb7403f89eb44545a5aa0e90bec8385c71d4b2f70f54a0a8591f8`) as io's shared module
`packages/io/src/primordials/`, one object per io copy, evaluated before guest code; `node:events`'
bindings take it, its hand-built `primordials.ts` goes; PR #471's stream core switches to it after
#482 lands (an import change: same per-context wrapper shape). url-legacy, node-blob, node-encoding
and the event-target unit keep their own primordials for now — one shared object per realm for all
of them stays this item's question.

Per-host probe of the file run unedited in its per-context wrapper (`exports, primordials,
privateSymbols, perIsolateSymbols`) on a fresh `{}` (PR #471's author, 2026-11-29):

| host | keys | one build (cold / median) | missing among the 51 builtins it enumerates |
|---|---|---|---|
| Node main realm | 814 | 2.4 / 1.2 ms | none |
| Node `vm` context | 813 | 2 / 1 ms | none |
| isolated-vm 7.0.2 isolate | 813 | 2 / 1 ms; compiled once, 30 fresh contexts: 1.82 ms median, p90 2.24 | none |
| Chromium 148 page / worker | 825 | 5 / 1.1 ms; 2.5 / 1.0 ms | none |
| Chromium 108.0.5359.29 page / worker | 777 | 2.1 / 1.2 ms; 3.5 / 1.4 ms | none |

It copies what exists: on 108 `PromiseWithResolvers`, `SymbolAsyncDispose`, `SymbolDispose` are
absent (the same three a hand-built object lacks). 21 700 B raw / 5 141 B gzip unminified. Compare
against Node only under `--no-node-snapshot`: the snapshot-built object lacks 9 keys (`PromiseTry`,
`ErrorIsError`, `RegExpEscape`, `MathF16round`, `AtomicsPause`, the Float16 `DataView` pair,
`ErrorStackTraceLimit`, `ErrorPrepareStackTrace`); a rebuilt one has one extra, `ErrorPrepareStackTrace`.
In #471 the conversion removed 296 of 502 generated binding mutants.
