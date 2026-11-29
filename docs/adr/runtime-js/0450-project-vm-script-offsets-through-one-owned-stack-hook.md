# ADR 0450: Project vm script offsets through one owned stack hook

Status: Accepted
Date: 2026-09

> TL;DR: host-realm `vm.runInThisContext` / `vm.Script` honour `lineOffset` /
> `columnOffset` by carrying them in a per-script `sourceURL` identity and
> projecting every CallSite of that script through one rifty-owned
> `Error.prepareStackTrace` accessor; sandbox entry points stay loud.

Partially supersedes ADR-0136: its Context option-1 rejection of a permanent
rifty-owned global `Error.prepareStackTrace` hook no longer holds once an
offset script ran, because §3's accessor then stays until `delete`. Corrects
ADR-0136's Decision install/restore clause: while the owner is installed the
window reads and writes the assigned hook through it (§5); idle restores the
value, never the slot, and never deletes the owner. Reason: Node offsets every
frame of a script whenever it is formatted (parity `deferred-line1/2`,
`captureStackTrace`, `vm/run-in-this-context-offsets-async`), and vitest
4.1.11 calls test bodies after its module evaluator returns, so a window
scoped to evaluation (the ADR-0136 pattern) misses them. Scope bound: nothing
is installed before the first offset script. ADR-0136's scoped TS remap,
decoder, registry and top-level scope stand. ADR-0142 D2 host-realm routing
and the sandbox engines are unchanged (additive).
Independent DEC-2 decision review, 2026-09-25: justified-with-fixes; dated
note in ADR-0136 and README §Corrections row.

## Context

vitest 4.1.11 evaluates every test module with
`vm.runInThisContext(prefix + code, { filename, lineOffset: 0, columnOffset: -prefix.length })`;
vite 8.0.16's module runner assigns its own `Error.prepareStackTrace` and reads
CallSite getters before its source-map lookup. Rifty throws for any non-zero
offset. Node applies offsets in V8's script origin: every line shifts by
`lineOffset`, physical line 1 by `columnOffset`, never clamped; getters
return null for a value ≤ 0 (evidence:
`docs/backlog/runtime-js/reference/vm-run-in-this-context-offsets-evidence.md`).

Rifty's host-realm script is an indirect `eval` + `sourceURL`: no origin
offsets. Chromium 148 has no embedder stack callback, starts with
`Error.prepareStackTrace` undefined, honours an accessor there (getter per
format, receiver `Error`), and freezes every `CallSite.prototype` method
(non-writable, non-configurable).

## Candidates

1. **Source prefix** (newlines / spaces before the code) — minimal interface,
   native in every formatter. Killed: negative offsets (vitest's
   `columnOffset`) have no text form.
2. **Filename-keyed offset map + rendered-string rewrite** (PR #349). Killed:
   offsets belong to the script (same filename, other offsets — evidence P2);
   guest hooks read raw CallSites.
3. **Encoded `sourceURL` + permanent data-property dispatcher** (PRs #351,
   #352). Killed: vite's `Error.prepareStackTrace = …` replaces it, so vite
   reads the encoded URL from `getScriptNameOrSourceURL()` and misses the
   module's source map (vite `module-runner.js:829,954`).
4. **Patch `CallSite.prototype` getters** — would reach every hook. Killed:
   Chromium rejects the write (`Cannot redefine property: getLineNumber`).
5. **Scoped window** (ADR-0136 pattern: install while the script evaluates,
   restore when idle). Killed: functions the script defines are formatted
   after evaluation (parity `deferred-line1/2`, `captureStackTrace`, async
   rows).
6. **Per-script identity + owned accessor** — chosen.

## Decision

1. **Validation.** `lineOffset` / `columnOffset` are Node's `validateInt32`
   (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`) on every `vm` entry point, in
   Node's order (lineOffset first; `compileFunction` columnOffset first).
   `vm.Script` stores its constructor offsets; `Script#runInThisContext`
   options carry none.
2. **Identity.** A non-zero-offset script is evaluated with a `sourceURL`
   carrying its offsets and its percent-escaped filename (Node's
   `evalmachine.<anonymous>` when absent). Stateless: no registry; two scripts
   share an identity only when filename and offsets are equal. Zero offsets
   keep today's `sourceURL = filename`, unless the filename itself starts with
   the identity scheme (then encoded, never read back as offsets).

   **Own `sourceURL`.** V8 names a script by its last valid
   `//# sourceURL=` / `//@ sourceURL=` comment and then drops the origin
   offsets from line/column/`toString` but keeps them on the enclosing getters
   (evidence §Own sourceURL); rifty's appended comment would win. For code that
   spells `sourceURL`, V8 itself reads the name first: the code as the body of
   a never-called function, named by frame 0 of an error created before it,
   with `Error.stackTraceLimit` / `Error.prepareStackTrace` borrowed by
   descriptor and restored as found. V8 skips a JS hook while it formats a
   stack (vm called inside a hook or a formatter's getter, overflow); the
   probe knows its hook ran and otherwise reads V8's own rendering of the
   frame (`Error\n    at eval (<name>:3:8)`; unnamed code renders its eval
   origin, spaced, never a name), the probe error's `name` / `message` being
   own data so no guest accessor runs; any other rendering is
   `NotImplementedError('vm.runInThisContext.ownSourceURL')`. Zero offsets:
   nothing appended (V8 keeps the own name). Offsets: the identity carries the own name too. An
   identity-shaped own name always goes through an identity. A JS lexer was
   rejected: regex/division, templates and V8's comment grammar are V8's to
   decide.
3. **One owner of `Error.prepareStackTrace`.** The first offset script (and
   every later one, if the owner was removed) installs a configurable,
   non-enumerable accessor that keeps the guest-assigned value. Getter: a
   guest function → a cached wrapper that calls it with projected CallSites;
   anything else → a default named `ErrorPrepareStackTrace` (length 2) that
   renders Node 24's `defaultPrepareStackTrace`
   (`Error.prototype.toString` header + `\n    at ` frames). Setter stores
   the unwrapped value (wrapper → its function, default → unset).
4. **Projection.** A CallSite whose `sourceURL` is an offset identity is
   handed out as a Proxy (prototype and names are CallSite's): line, column,
   enclosing line/column shift per Node with null for ≤ 0;
   `getScriptNameOrSourceURL` returns the own name, else the filename;
   `getEvalOrigin` the filename; `toString` rewrites the identity to
   `name[:line[:col]]` (zero omitted, negatives printed). Under an own name
   line/column/`toString` stay unshifted, enclosing getters shift (V8). Other
   CallSites pass through untouched.
5. **ADR-0136 window** reads and writes the slot through the owner while it is
   installed, so its restore sees its own dispatcher and never deletes the
   owner.
6. **Sandbox entry points** (`runInContext`, `runInNewContext`,
   `Script#runInContext` / `#runInNewContext`, `compileFunction`) keep named
   `NotImplementedError`s for valid non-zero offsets (ADR-0142 engines have no
   script origin).

## Consequences

- vitest's module evaluator runs; vite's hook and default stacks show Node's
  positions; no package-specific code.
- Recorded divergences once an offset script ran (compat ❌): the slot is an
  accessor (Node: data property); reading it back after assigning a function
  yields a wrapper that delegates to it, after assigning a non-function the
  default (Node: the assigned value).
- `delete Error.prepareStackTrace`, an error formatted inside a hook, or stack
  overflow bypasses the owner: offset frames show the encoded identity
  (visible, never a plausible `file:line:col`) until the next offset script.
- `eval` / `new Function` inside an offset script: their eval origin shows the
  encoded identity without position (Node: `file:line:col`).
- A frozen `Error` (non-configurable stack slots) is
  `NotImplementedError('vm.runInThisContext.frozenError')` for an offset script
  or code that spells `sourceURL` (Node runs both); plain code still runs.
- Code that spells `sourceURL` is parsed twice (probe + evaluation).
- Unchanged, outside this ADR: eval-shaped host-realm frames, the absent
  default `displayErrors` decoration, and Chromium's `undefined` default hook
  before any offset script (evidence §Discovered).

## CJS compiler boundary

- 2026-10-20 — CJS does not use the vm hook: non-configurable guest hooks
  must preserve ordinary require and raw filenames. A standalone strict
  directive on line one with a single-line filename permits an anonymous
  indirect-eval factory prefix on
  that non-executable line; executable lines retain native coordinates.
  Captured eval; Function validates the body before eval to prevent wrapper
  escape. Other source shapes retain the existing Function compiler (+2 lines).
  No filename registry, stack-hook ownership or package-specific predicate.
  Native and Chromium differentials: cjs-stack-boundary; stock esbuild error
  fields stay exact. Remaining generic offsets: backlog/runtime-js/cjs-wrapper-stack-positions.
- 2026-10-20 — Chromium 148, three fresh contexts: Vite 7.3.6 CJS factory
  compilation median 3.120 ms versus 1.890 ms with Function alone (+1.230 ms).
  TypeScript 5.9.3 starts with a license comment, so ordinary require uses one
  Function; the TS language-service has its own single-Function compiler.
  No runtime change. Method/raw timings: `docs/backlog/runtime-js/cjs-wrapper-stack-positions.md`.
- 2026-11-22 — every CJS source now shares line one with the anonymous
  indirect-eval prefix (Function still validates the body first, so nothing
  escapes the wrapper): all lines keep their native numbers, the factory is
  named `Object.<anonymous>` (V8 renders Node's nameless wrapper so; a guest
  reads that name through a sloppy `arguments.callee` or
  `CallSite.getFunctionName()`, Node `''`/null). Line-1 columns stay right of
  the source by the prefix in `err.stack` and CallSites — a one-line
  (minified) bundle maps through its source map to a plausible wrong original
  position (before: unmappable +2 lines). Only the fatal report projects
  line-1 columns back, and drops V8's `eval` name where the source shows the
  function anonymous, from a per-filename prefix length kept by the factory:
  the one filename record, read by no stack formatter or hook; a guest
  Function/eval whose sourceURL is a module's filename is projected there too.
  Still no stack-hook ownership. Cost: 3061-module CJS tree, CPU median +5%
  (one extra parse per module that had none). Critic 2026-11-22: direction
  holds, no cheaper route (no eval offsets in V8). ADR-0571.
- 2026-11-22 — correction to the line above: Function validated the wrapper
  with the body, so a stray `}` of the body closed it and the file ran its
  remaining lines silently (external review round 1, B2). Now the source
  alone is validated as a function body (Node `compileFunction`); only then
  can no `}` of it close the wrapper. Syntax errors are diagnosed without
  evaluating any text. Carriers: `cjs-factory.test.ts` (no line of an
  escaping source runs), `node-file-parity` rows `stray-*`, `wrapper-escape`.
- 2026-11-22 — correction (external review round 2, N3): behind the shared-line
  prefix a file's start is no longer the start of input, so a legal leading
  `-->` comment (after whitespace or one-line block comments) became an
  operator and the file was refused. Such a `-->` is rewritten to `//>` (the
  same comment, same length) in the evaluated text only; validation still
  sees the source as is. Class swept against Node: `-->` (bare, after spaces,
  after a block comment, after a multi-line one), `<!--`, `#!`, ` #!`, BOM,
  BOM + `#!` (the loader now keeps a CJS file's BOM as Node reads it, so this
  fails as Node's does), the directive prologue: entry row
  `first-line-html-close`, `cjs-factory.test.ts`. A guest reading the module
  function's text (`arguments.callee.toString()`) sees `//>`.
- 2026-11-22 — cost, recorded as measured (no cheaper route without evaluating
  the source was found by the author or either reviewer): every module is now
  compiled twice (Function over the source alone, then the wrapped eval);
  main compiled once except a `"use strict"`-led file. CPU, Node 24.16.0,
  macOS: (a) author, compile only, 3061 real npm CJS files from this repo's
  `node_modules` (27.7 MB): 552 → 716 ms median of 10 (+30%; host load ~100);
  (b) external reviewer Opus, compile on 3061 real modules: 403 → 869 ms;
  (c) external reviewer Sol, synthetic 3061-module tree (`module.exports = n`):
  load 94 → 125 ms (+33%), compile 24.7 → 47.2 ms; (d) author, same synthetic
  tree, load 110–112 → 118–122 ms (+7–10%). The 2026-11-22 line's +5% and the
  2026-10-20 line's "ordinary require uses one Function" are superseded.

## Corrections

- 2026-11-29 — ADR-0581 owns the slot: the accessor (§3) lives in
  `runtime-js/src/internal/error-stack-hook.ts`, its default read back is the
  realm's Node default (`ErrorPrepareStackTrace`, installed before guest code,
  identity kept across the first offset script), and the Consequences line
  «Chromium's `undefined` default hook before any offset script» no longer
  holds. Projection, identity and validation (§1, §2, §4–§6) unchanged.
