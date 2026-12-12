---
area: runtime-js
status: draft
title: QuickJS vm reads a guest array index or Symbol.toStringTag on first exposure
created: 2026-12-12
why: A guest getter can run during a host disposer call even when the method only increments a counter. Node leaves it untouched.
sources: [PR-777, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/vm/membrane.ts, packages/runtime-js/src/builtins/vm/quickjs-dispose-symbols.test.ts]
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
  for (const expr of ['Object.defineProperty([],0,{get(){hit();return 2}})',
    '{get [Symbol.toStringTag](){hit();return "Object"}}', '{get x(){hit();return 1}}',
    '{toJSON(){hit();return null}}']) {
    const samples = [];
    for (const n of [0, 1, 2]) {
      let reads = 0;
      const resource = {count: 0, [Symbol.dispose]() { this.count++; }};
      const sb = {resource, hit() { reads++; }, count: () => reads};
      if (engine === vm) vm.createContext(sb);
      try {
        const src = 'resource.extra=' + expr + ';' + 'resource[Symbol.dispose]();'.repeat(n) + 'count()';
        samples.push([engine.runInContext(src, sb), reads]);
      } finally {
        if (engine === q) q.disposeContext(sb);
      }
    }
    console.log(expr, JSON.stringify(samples));
  }
}
EOF
```

Pairs count reads at guest return and after sweep.

| Case | No call | One call | Two calls |
| --- | --- | --- | --- |
| Node, all four | `[0,0]` | `[0,0]` | `[0,0]` |
| QuickJS, array index or tag getter | `[0,1]` | `[1,1]` | `[1,1]` |
| QuickJS, ordinary getter or `toJSON` | `[0,0]` | `[0,0]` | `[0,0]` |

The first disposer call moves the read from final sweep into receiver synchronization.
The first host wrapper snapshots array elements or inspects the guest brand. Reusing
that wrapper adds no reads here. `vm-membrane-reads-proxies` covers Proxy traps,
`vm-membrane-array-host-constructor` the realm of array method results. These samples
use ordinary guest values. The rewrite engine was outside the probe.

## Challenge

challenge: 2026-12-12 — finding capture; no premise critic (README §Challenge)
