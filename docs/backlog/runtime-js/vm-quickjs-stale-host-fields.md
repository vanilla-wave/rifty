---
area: runtime-js
status: draft
title: QuickJS vm can overwrite host edits to cached objects between runs
created: 2026-12-12
why: A program reusing a vm context can read an old configuration and lose the host's update even when the guest only reads it.
sources: [PR-777, ADR-0142, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/vm/membrane.ts]
---

## Context

Run from the repository root with Node v24.16.0 and installed workspace dependencies.

```sh
node --experimental-transform-types --input-type=module <<'EOF'
import vm from 'node:vm';
import { quickjsEngine as q } from './packages/runtime-js/src/builtins/vm/quickjs-engine.ts';
import { ensureVmEngineReady } from './packages/runtime-js/src/builtins/vm/quickjs-loader.ts';
await ensureVmEngineReady();
for (const engine of [vm, q]) {
  const sb = { cfg: { mode: 'dev' }, items: [1, 2], outer: { inner: { v: 1 } } };
  if (engine === vm) vm.createContext(sb);
  try {
    engine.runInContext('0', sb);
    sb.cfg.mode = 'prod';
    sb.items.push(3);
    sb.outer.inner.v = 2;
    const result = engine.runInContext('JSON.stringify([cfg.mode, items.length, outer.inner.v])', sb);
    console.log(result, sb.cfg.mode, sb.items.length, sb.outer.inner.v);
  } finally {
    if (engine === q) q.disposeContext(sb);
  }
}
EOF
```

| Engine | Guest result | Host after sweep |
| --- | --- | --- |
| Node | `["prod",3,2]` | `prod 3 2` |
| QuickJS | `["dev",2,1]` | `dev 3 1` |

The same behavior occurs with the merge-base membrane at `92efd5ea6`. Cached ordinary
seeds retain their first values. The sweep writes stale fields back. Top-level binding
replacement and the direct fields of disposable receivers have separate refresh paths.
`vm-test-pinning` covers missing tests for structural deletion and callbacks. This finding
concerns changes to existing values and array growth. No rewrite-engine measurement.

## Challenge

challenge: 2026-12-12 — finding capture; no premise critic (README §Challenge)
