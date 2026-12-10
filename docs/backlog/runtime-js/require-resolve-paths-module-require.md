---
area: runtime-js
status: draft
title: "`require.resolve(id, { paths })`, `require.resolve.paths` and `module.require` as in Node"
created: 2026-11-22
why: "`require.resolve` silently ignores `options.paths` (resolves from the caller instead); `require.resolve.paths` and `module.require` are absent"
sources: [PR-421-external-review-round-1, ADR-0596]
code: [packages/runtime-js/src/module-loader/loader.ts, packages/runtime-js/src/module-loader/cjs.ts]
---

## Context

Node: `require.resolve.paths(request)` lists the lookup dirs, `module.require(id)` requires relative to the module. Found by the PR #421 external review (round 1, Node v24.16.0), not in the corpus of
ADR-0571; not reproduced by this capture beyond the reviewer's run.

2026-12-09 (t3/vfs-modes-links, writing parity case `modules/pnpm-layout`; row removed):
`loader.ts` `req.resolve = (specifier) => …` takes no options — `{ paths }` is dropped
silently (a Fidelity defect, not a gap), and `require.resolve.paths('x')` is
`TypeError: require.resolve.paths is not a function`. Node probe 2026-12-09 (v24.16.0, `node -e` in
`<S>/app`, `<S>/dep/node_modules/foo/index.js`): `require.resolve('foo', { paths: ['<S>/dep'] })`
→ `<S>/dep/node_modules/foo/index.js`; `require.resolve('foo')` → `MODULE_NOT_FOUND`;
`require.resolve.paths('foo')` → `['<S>/app/node_modules', '<S>/node_modules', …]`.

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
