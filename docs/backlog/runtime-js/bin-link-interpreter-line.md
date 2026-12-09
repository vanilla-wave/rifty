---
area: runtime-js
status: draft
title: A `.bin` link runs as node whenever its `#!` line has `node` between non-word characters, and drops the line's arguments
created: 2026-12-09
why: "`binIsNodeLink` matches `/\\bnode\\b/` on the target's first line: `#!/usr/bin/env -S node --no-warnings` runs without the flag; `#!/usr/bin/env ts-node`, `vite-node`, `node --flag`, a CRLF `node` and `#!/opt/node/bin/<other>` run as node where Linux runs the other program or env fails (exit 127)"
sources: [PR-733, PR-729]
code: [packages/runtime-js/src/builtins/node-entry.ts]
---

## Context

PR #733 review (whole-diff round, finding C1-2/C1-3). `node_modules/.bin/<name>` as npm writes it is
a link to the bin; `binIsNodeLink` (`node-entry.ts`) reads the target's first 256 bytes, and when
the first line starts with `#!` and matches `/\bnode\b/` runs the target as `node <link>`, the
rest of the line ignored. Any other `#!` (or none) is `NotImplementedError('runtime-js.bin-launcher')`.

Linux (WSL 6.18, bash 5.2, GNU env, Node v24.16.0, 2026-12-09), `node_modules/.bin/x -> ../../pkg/x.js`,
`x.js` printing `process.execArgv` and its arguments, run as `node_modules/.bin/x a`:

| `#!` line | Linux | rifty (`runNodeEntry({ bin: true })`, unit harness at 3ca336129) |
|---|---|---|
| `#!/usr/bin/env node` | `node-ran  a` | same |
| `#!/usr/bin/env -S node --no-warnings` | `node-ran --no-warnings a` | runs as node, the flag not applied |
| `#!<abs>/node --no-warnings` | `node-ran --no-warnings a` | runs as node, the flag not applied |
| `#!/usr/bin/env node --no-warnings` | `/usr/bin/env: 'node --no-warnings': No such file or directory` | runs as node |
| `#!<abs>/opt/node/bin/py` (a `sh` script) | `fake-python-ran node_modules/.bin/x a` | runs as node |
| `#!/usr/bin/env ts-node` (none installed) | `/usr/bin/env: 'ts-node': No such file or directory` | runs as node |
| `#!/usr/bin/env vite-node` (none installed) | `/usr/bin/env: 'vite-node': No such file or directory` | runs as node |
| `#!/usr/bin/node-18` (absent) | `cannot execute: required file not found` | runs as node |
| `#!/usr/bin/env node` + CR (CRLF file) | `/usr/bin/env: 'node\r': No such file or directory` | runs as node |
| `#!/usr/bin/python3` | python | `NotImplementedError('runtime-js.bin-launcher')` (loud) |

`\b` treats `-` and `/` as boundaries, so any name or path segment `node` matches; with `ts-node` or
`vite-node` installed Linux runs that program (its own loader), rifty runs plain node.

Fix (manager's decision, PR #733): once PR #729 is on main, `binIsNodeLink` reads the line with
`parseInterpreterLine(bytes)` from `@riftydev/vfs`, one `#!` parser, no interim one here.
Open: `isNodeInterpreter(line)` (#729 head) is true only for an absolute `…/node`
(`#!/usr/bin/env node` → false in its own test), while the env forms (`env node`, `env -S node …`)
are read by shell's `executable-file.ts` (`envForm`), which runtime-js cannot import; #729's vfs
changelog bullet claims `isNodeInterpreter` covers `env node` / `env -S node`. Using it as is would
refuse npm's commonest form. The fix needs the env reading where runtime-js can reach it (vfs).
Follow-up PR by the PR #733/#729 manager after both merge.

Owner: runtime-js node-entry. Trigger: #729 on main. Compat: ⚠️ `process.md` row
"`./path/to/file [args]` direct Node entry".

Dedup (2026-12-09): «shebang», «#!», «bin-launcher», `binIsNodeLink` in titles, `code:` and traps:
`shebang-non-lf-line-terminator` (line terminator of a module's own `#!`, not a `.bin` dispatch),
`npm-client/bin-entries-as-links` (npm-client writes shims, not links): neither covers it.

## Challenge

challenge: 2026-12-09 — none (finding capture; README §Challenge)
