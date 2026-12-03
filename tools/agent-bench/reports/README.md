# Agent benchmark evidence

Run directories contain raw transcripts, terminal output, model/config/profile
facts, real browser traces, final file differences and common judge evidence.
Edit failureClass/note after inspecting a failed run, then regenerate the
summary with `pnpm agent-bench report <directory>`. Six accepted classes:
agent, rifty-runtime, rifty-tooling, ai-mode-ux, provider, task-bad.
Committed summaries retain the measured matrix; raw run directories are local.

Committed bytes name no internal host (`check:internal-hosts`, ADR-0583). Ten
archives recorded before 2026-12-03 were redacted: mirror host → `redacted-mirror.test`,
its URL query dropped, developer-machine listings replaced by a marker line; recorded
and current hashes are in ADR-0583. Reports before that date cite the corpus seeds'
previous `lockSha256` (mirror `resolved`, same integrity) and cannot be a `compare`
baseline for later runs. Native lanes install from registry.npmjs.org whatever registry
the user config or env names (scoped registries excepted).
