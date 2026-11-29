---
area: runtime-js
status: draft
title: A CJS module's CallSites read as eval code (`isEval()` true, `getFileName()` null)
created: 2026-11-29
why: depd, callsites, get-caller-file and similar hooks read `getFileName()` to find the calling module; rifty answers null where Node answers the file
sources: [docs/adr/runtime-js/0450-project-vm-script-offsets-through-one-owned-stack-hook.md, docs/backlog/runtime-js/vm-host-realm-frame-naming.md]
code: [packages/runtime-js/src/module-loader/cjs.ts]
---

## Context

Found by unit `runtime-js/realm-default-prepare-stack-trace` (ADR-0581),
carrier row `stack-callsite-shape` (pinned). A CJS module is compiled as an
indirect `eval` + `sourceURL` (ADR-0450 §CJS compiler boundary), so V8 reports
its frames as eval code. `main.js`:

```js
Error.prepareStackTrace = (_, s) => s;
const f = () => new Error('x').stack;
const s = f();
console.log(JSON.stringify(s.slice(0, 2).map((c) => [c.getFunctionName(), c.isEval(), c.getTypeName(), c.getFileName(), String(c)])));
```

```
node v24.16.0 main.js   [["f",false,null,"<root>/main.js","f (<root>/main.js:2:17)"],[null,false,"Object","<root>/main.js","Object.<anonymous> (<root>/main.js:3:11)"]]
isolate guest (require) [["f",true,null,null,"f (/workspace/main.js:2:17)"],["Object.<anonymous>",true,"Object",null,"Object.<anonymous> (/workspace/main.js:3:11)"]]
```

`getScriptNameOrSourceURL()` is the file on both; `String(c)` matches. The
vm host-realm twin is `vm-host-realm-frame-naming` (same V8 cause, vm
scripts). Browser hosts: the carrier's pins.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
