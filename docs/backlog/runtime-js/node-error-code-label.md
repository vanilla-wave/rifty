---
area: runtime-js
status: draft
title: Node errors rifty throws lack Node's `[ERR_X]` label and error class
created: 2026-11-24
why: "`String(e)`, the stack's first line, `util.inspect` and fatal reports print `TypeError: …` where Node prints `TypeError [ERR_X]: …`; code matching `e.toString()` or log parsers on the label see a different error"
sources: [docs/public/compat/isolate-host.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [packages/runtime-js/src/builtins/process-warnings.ts, packages/isolate-guest/src/guest/navigator.ts, packages/isolate-guest/src/guest/node-validators.ts, packages/runtime-js/src/internal/node-received.ts]
---

## Context

Found by PR #436 (isolate `navigator` with Node's shape) (parity of
`new Navigator()`). rifty builds Node errors as `Object.assign(new
TypeError(msg), { code })` (e.g. `process-warnings.ts` `invalid`,
`web-shim.ts` `argType`, `navigator.ts`). Measured 2026-11-24, `runCode`
vs `node -e`, Node v24.16.0:

```
try { new Navigator() } catch (e) { console.log(String(e), e.stack.split('\n')[0], Object.getPrototypeOf(e) === TypeError.prototype) }
  Node : TypeError [ERR_ILLEGAL_CONSTRUCTOR]: Illegal constructor ×2, false
  rifty: TypeError: Illegal constructor ×2, true
try { process.emitWarning(1) } catch (e) { console.log(String(e)) }
  Node : TypeError [ERR_INVALID_ARG_TYPE]: The "warning" argument must be …
  rifty: TypeError: The "warning" argument must be …
```

Same class, PR #435 (isolate `http`/`https`/`net`), same probe: `require('net').setDefaultAutoSelectFamily(1)` →
Node `TypeError [ERR_INVALID_ARG_TYPE]: The "value" argument must be of type boolean. Received type number (1)`
(`String(e)` and stack), rifty `TypeError: The "value" …` — sites `node-validators.ts` `nodeError`
(the guest's `http`/`net` validators) and `node-received.ts` `invalidArgType`. Wider on the same
kind of call, no validation at all: `require(1)` → Node `TypeError [ERR_INVALID_ARG_TYPE]: The "id"
argument must be of type string. …`, rifty `TypeError: specifier.startsWith is not a function`;
`require('path').join(1)` → Node the same `ERR_INVALID_ARG_TYPE` (`"path"`), rifty returns a string.

`name`, `message`, own enumerable `code` match. Uncaught, the fatal report
prints `TypeError: Illegal constructor … { code: 'ERR_ILLEGAL_CONSTRUCTOR' }`
(Node: the labelled header). Browser hosts share the runtime code (not
measured there). No mechanism exists: each site builds its own error.
Pinned: `packages/isolate-host/tests/navigator.test.ts` declared-gap row.
Through `util.format('%s', e)` (PR #449 review, verified 2026-11-25): Node's error class has
its own `toString`, so `%s` prints one line `TypeError [ERR_INVALID_ARG_TYPE]: The
"inspectOptions" argument …` (`util.formatWithOptions(null, 'x')`); rifty's plain `TypeError`
takes the inspect branch and prints `TypeError: The …` plus its stack.
Compat isolate-host.md "Node errors rifty throws" ⚠️.

Stack-header mechanism (2026-11-29, ADR-0581): the realm default hook prints
`Name [CODE]: message` for an error carrying the realm's `kIsNodeError`
(`@riftydev/io/errors`); a site built as Node's class shape with it gets the
header. Pinned: carrier row `stack-node-errors` `handwritten`.

## Question

One shared Node-error constructor (Node's `makeNodeErrorWithCode`: class per
base, `toString` with the label, labelled stack header) for every rifty site,
or per-site? Needs the inventory of sites and the stack-header mechanism in
both realms (V8 `Error.captureStackTrace` header vs rifty's formatter).

## Next

Owner runtime-js. Trigger: a package or test matching the `[ERR_X]` label in
`String(e)`/`stack`, or the next unit that adds a Node error site.
