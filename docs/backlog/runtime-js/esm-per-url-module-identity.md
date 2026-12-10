---
area: runtime-js
status: draft
title: An ES module imported by two URLs that differ only in query or hash is one instance, where Node evaluates it once per URL
created: 2026-12-09
why: the loader keys ES modules by file path (`ResolvedModule.id`), not by URL; a cache-busting re-import (`import(url + '?t=' + Date.now())`) silently gets the first, stale instance
user_story: As an agent running a program that reloads a changed module by re-importing it with a fresh query, I want a new evaluation as Node gives, but today the second import returns the first instance without a sign
sources: [packages/isolate-host/tests/esm-files-rows.ts, tests/browser-unit/fixtures/node-file-programs.ts, docs/backlog/runtime-js/esm-loader-node-divergences.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/resolver.ts, packages/runtime-js/src/module-loader/registry.ts, packages/runtime-js/src/module-loader/esm-job.ts]
---

## Context

Measured 2026-12-07/09, isolate guest (`sandbox.exec`) vs live `node <entry>` v24.16.0 over the same
files (20 plain + 20 beside a busy loop, one Node answer each); rows of
`packages/isolate-host/tests/esm-files-rows.ts`, browser row `esm-file-url-query`. Shared loader:
every host by source.

Silent:

- `import(new URL('./m.mjs?a', import.meta.url))` then `?b` (a `URL` object or a `file:` URL string):
  one instance, the query dropped (`fileUrlToVfsPath`); Node: two evaluations, `a !== b`.
- a relative specifier holding `?`/`#` names a file literally so named when one exists:
  `import('./a#b.js')` loads `a#b.js`; Node reads `#b.js` as a hash (`ERR_MODULE_NOT_FOUND`).

Loud:

- a relative string specifier with `?`/`#` (`import('./m.mjs?x=1')`): `MODULE_NOT_FOUND`; Node: one
  instance per URL (3 for none, `?x=1`, `#h`).
- `import.meta.resolve('./m.mjs?x')`: `MODULE_NOT_FOUND`; Node `file:///…/m.mjs?x`.

Equal to Node: a CommonJS target imported by two queried `file:` URLs evaluates once (Node's CJS cache
is by filename); entry paths holding `#`/`?` (`node 'a#b.js'`, `c#d/a#b.mjs`, `q?.js`) run as files.

Tried and withdrawn (PR #664 review, rounds 1–2): a `NotImplementedError('module-loader.url-instance')`
check inside `resolver.resolve` for `?`/`#` in relative, absolute and `file:` specifiers. It threw where
Node runs: entry paths holding `#`/`?` (CommonJS and ES module entries), `import.meta.resolve` with a
query, and a CommonJS target with a query. Reverted; the manager kept main's behaviour declared (A) and
sent per-URL identity here (2026-12-07).

## Question

How the registry gets a URL key separate from the file path: `ResolvedModule.id` (path) carries source
reads, `import.meta.filename`/`dirname`, stack frames, source maps and ~144 uses in
`packages/runtime-js/src/module-loader`, while Node keeps the query/hash only in the module's URL
(`import.meta.url` with it, `filename` without it), applies URL parsing (query, hash, percent-decoding)
only to import specifiers, never to entry paths or `require`.

## Next

Owner runtime-js, every host. Trigger: a program or tool that re-imports with a query (dev-server
reload, config watchers). The pinned rows above turn red when fixed (move them to Node).
