---
area: runtime-js
status: draft
title: The shared ES module loader resolves, shapes and reports several module forms unlike Node 24
created: 2026-12-07
why: with ES module files on in the isolate guest (`runtime-js/isolate-esm-files`) the loader's rows against live Node v24.16.0 show silent differences (a module loads or prints where Node throws or prints otherwise) and loud ones (a throw where Node loads, or Node's error with another text)
sources: [packages/isolate-host/tests/esm-files-rows.ts, packages/isolate-host/tests/require-esm.test.ts, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/resolver.ts, packages/runtime-js/src/module-loader/interop.ts, packages/runtime-js/src/module-loader/esm-job-preparation.ts, packages/runtime-js/src/module-loader/loader.ts]
---

## Context

Measured 2026-12-07 on the isolate guest (`sandbox.exec(entry)`) vs `node <entry>` v24.16.0 over the
same files; each is a pinned row of `packages/isolate-host/tests/esm-files-rows.ts` (owner this item)
or of `require-esm.test.ts` (hook rows). The loader is shared (`packages/runtime-js/src/module-loader`),
so the browser hosts carry the same code path — by source, not measured there. Compat: modules.md
"ES module resolution and shapes Node differs on".

Silent (a run Node fails or prints otherwise ends without a sign here):

- `import('./dir')` and `import('./m')` (no extension) load; Node: `ERR_UNSUPPORTED_DIR_IMPORT`,
  `ERR_MODULE_NOT_FOUND` — the resolver applies CommonJS file/directory probing to `import`.
- `console.log(require('./m.mjs'))`: `{ __esModule: true, default: [Getter] }`; Node
  `[Module: null prototype] { __esModule: true, default: 1 }` — `require(esm)` returns a plain
  object with getters, not the namespace.
- `Object.keys(namespace of a CommonJS module)`: `default,module.exports,b,a,__esModule`; Node sorts
  (`__esModule,a,b,default,module.exports`). Same constructor as `builtin-esm-namespace-key-order`.
- `import * as j from './x.json' with { type: 'json' }`: keys `default` and each top-level key, so
  `import { k } from` a JSON file loads; Node: `default` only (a named import is a SyntaxError).
- `import(new URL('./m.mjs?a', import.meta.url))` and `?b`: one shared instance, the query dropped
  (Node: two). The registry is keyed by file path (`ResolvedModule.id`), not by URL. A gap in the
  resolver (PR #664 review round 1) also threw for entry paths holding `#`/`?` and for
  `import.meta.resolve` (round 2): reverted.
  Per-URL identity: `runtime-js/esm-per-url-module-identity`.
- a trailing slash: `import('./m.mjs/')` loads `m.mjs` (Node `ERR_UNSUPPORTED_DIR_IMPORT`),
  `require('./c.js/')` loads `c.js` (Node `MODULE_NOT_FOUND`).
- `import('./dep%20name.mjs')`: the file named `dep%20name.mjs` (Node decodes: `dep name.mjs`).
- `require.extensions['.js']({}, file)` over an ES module file loads; Node `TypeError:
  module._compile is not a function` (`require-esm.test.ts` hook rows).

Loud (throws where Node loads, or Node's error under another text):

- `?query` / `#hash` in a relative import specifier (and `import.meta.resolve`): `MODULE_NOT_FOUND`;
  Node: one instance per URL (3 instances) / the URL with its query. Silent when a file is literally so
  named: `import('./a#b.js')` loads `a#b.js` (Node: `./a` + hash, `ERR_MODULE_NOT_FOUND`).
  `runtime-js/esm-per-url-module-identity`.
- self-reference by package name (`import('app')` inside `app` with `exports`): `MODULE_NOT_FOUND`;
  Node loads.
- texts: `ERR_PACKAGE_PATH_NOT_EXPORTED` (quotes, no `imported from`), missing named export
  (absolute path, `(imported by …)`), named import the CJS lexer does not see (rifty's generic
  missing-export text instead of Node's CommonJS hint), `ERR_REQUIRE_ASYNC_MODULE` (path instead of
  Node's `Use import() instead…` text), `ERR_UNKNOWN_BUILTIN_MODULE` (`import('node:nope')`) and `ERR_UNSUPPORTED_ESM_URL_SCHEME`
  (`import('nope:x')`) are `MODULE_NOT_FOUND`, `ERR_REQUIRE_CYCLE_MODULE` (no `(from <parent>) A cycle
  involving require(esm) is not allowed…` tail).

None blocks the PR's carriers (office `.mjs` programs, pdfkit 0.21.0, pdfmake 0.3.16, nanoid 5).

## Next

Owner runtime-js. Each item: its pinned row turns red when fixed (move the pin to Node). Silent ones
first; trigger: a package or program that relies on extensionless `import` failing, on
`require(esm)`'s printed shape, or on namespace key order.
