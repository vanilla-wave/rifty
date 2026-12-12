---
area: runtime-js
status: draft
title: CommonJS ignores NODE_PATH when resolving a bare package
created: 2026-12-12
why: A CLI launched with an extra module directory sees NODE_PATH yet cannot load a dependency from it.
sources: [PR-775-external-review-round-2]
code: [packages/runtime-js/src/module-loader/resolver.ts]
---

## Context

❌ COI Workbench, empty project with no node_modules. In a private directory
with package.json `{"name":"path-probe","private":true}`, create these files.

```sh
mkdir extra
echo 'module.exports="from-NODE_PATH";' > extra/zz-rifty-path-775.js
echo "console.log(process.env.NODE_PATH);try{console.log(require('zz-rifty-path-775'))}catch(e){console.log(e.code)}" > probe.cjs
NODE_PATH="$PWD/extra" node probe.cjs
```

Node v24.16.0 prints the absolute extra directory then `from-NODE_PATH`.
Workbench terminal `NODE_PATH=/home/project/extra node probe.cjs` prints
`/home/project/extra` then `MODULE_NOT_FOUND` (Chromium, ffa10fa70).
Earlier review reproduced the same miss on main 92efd5ea6 with a separate fixture.

`nodeModulesPaths` in [resolver.ts](../../../packages/runtime-js/src/module-loader/resolver.ts)
walks ancestor node_modules directories. The adjacent
[require.resolve item](require-resolve-paths-module-require.md) covers explicit
lookup options and APIs. This case uses plain `require` with the startup environment.
