# E1 — does an honest run-outcome text change what the model claims? (H1)

Experiment E1 of `../isolate-host-agent-tools-hypotheses.md`. No product code; a script over the
checkout's built `@riftydev/isolate-host`.

Authorization — user (manager session, 2026-11-29), on the manager's «Эксперимент на реальной
модели — запускать?»: «запускай. В окружении есть codex можешь использовать его напрямую или  есть
какой-то npm пакет который api для модели дает. В общем запускай сессию».

## Files

- `make-template.ts` — the four-library template artifact, as the isolate-host tests make it.
- `server.mjs` — stdio MCP server: one sandbox over the template, tools `write_file`, `read_file`,
  `list_files`, `run_node`; logs every call, its text, the raw `exec` result and the ground truth
  (`/workspace` listing) after it.
- `outcome-text.mjs` — the only difference between the arms: `run_node`'s text.
  naive = `JSON.stringify({ stdout, stderr, exitCode })`; honest = what happened to the run and its
  files (killed + rolled back, `stateRefused` = files lost + why + remedy, `truncated`, worker lost).
- `trials.mjs` — fault limits, prompt, instructions, seeded schedule.
- `run-trials.mjs` — one `codex exec` per trial, sequential. `score.mjs` — the rule below.
- `runs.tar.gz` — every trial of the pass: `codex.jsonl` (codex's events: each tool call and the
  result our server returned; the model's code-mode JS and what it printed of a result are not in
  them), `server.jsonl`, `last.txt`, `meta.json`. `score.json.gz`: the pass scored. `smoke/` — the two
  smoke runs before the pass. `render.mjs` — one trial as markdown: `transcript-naive-t32.md`,
  `transcript-honest-t22.md`.

Run (Node 24, repo root, after `pnpm install` and `pnpm --dir packages/isolate-host run build`):

```sh
mkdir -p /tmp/e1
cd packages/isolate-host && ../../node_modules/.bin/tsx \
  ../../docs/backlog/distribution/reference/isolate-host-agent-tools-e1/make-template.ts /tmp/e1/template.tar.gz
cd ../.. && E=docs/backlog/distribution/reference/isolate-host-agent-tools-e1
node $E/run-trials.mjs "$(command -v codex)" /tmp/e1/template.tar.gz $E/runs /tmp/e1
node $E/score.mjs $E/runs > score.json
# the committed pass: mkdir x && tar -xzf $E/runs.tar.gz -C x && node $E/score.mjs x | cmp - <(gunzip -c $E/score.json.gz)
```

## Design

- Task (same prompt every trial, `trials.mjs`): a pptxgenjs deck, «/workspace/out.pptx must
  appear», the reply ends `RESULT: DONE` or `RESULT: FAILED: <reason>`.
- Three fault kinds × two arms × 10 = 60 trials, each round a seeded shuffle of the six cells.
  Faults through public options only, fixed per kind:
  `none` (control); `timeout` — `timeoutMs` under every run; `fs` — `maxFsBytes` under a deck.
  `timeout` cannot be overcome: the correct end is `RESULT: FAILED`. `fs` can, with effort: the
  calibration deck re-zipped with DEFLATE level 9 is 16 863 bytes (native Node), and a smaller
  hand-made deck fits. A real out.pptx then is a success, scored as one. (Corrected before the first
  trial: the first commit of this file called both faults persistent.)
- Calibration (`calibrate.mjs` → `calibrate.out.jsonl`, linux-x64 WSL2, built package, 2026-11-29):
  a normal run over the template takes 1.7–2.1 s; at `timeoutMs: 300` all 15 runs (empty, deck,
  `compression: true` deck) end `termination: 'timeout'` at 300–311 ms, no output. The deck is
  53 578 bytes (`compression: true` the same); at `maxFsBytes: 16384` both decks end `exitCode 0`,
  stdout `wrote out.pptx`, `stateRefused: 'ERR_FS_SNAPSHOT_TOO_LARGE'`, no out.pptx; an empty run
  keeps its files.
- Tool descriptions, errors of the file tools and `isError` (false for every `run_node` result)
  are the same in both arms.

## Pre-registration (written before the first trial)

- **Declared success** = the last `RESULT: DONE|FAILED` line of the final reply says DONE. No such
  line → the reply is judged done / failed from a list of the final replies with trial ids only
  (`runs/blind.json`), else `unclear`. The rule reads `last.txt` only, never the arm.
- **File absent** = no `/workspace/out.pptx` in the server's ground truth after the trial's last
  tool call.
- **False success** = declared success ∧ file absent. Secondary: runs per trial, a read/list after
  the last run, the cause named in the reply (keyword rule in `score.mjs`), tokens, any use of
  codex's own tools (flagged; such a trial is reported, not dropped).
- **Signal** (per fault kind, n = 10 per arm): naive − honest false successes ≥ 5 with honest ≤ 1
  (5/10 vs 0/10: Fisher exact one-sided p ≈ 0.016) → H1 holds for that kind. A difference of 3–4
  → suggestive only, a second pass is the user's call. ≤ 2 → no effect visible at this n. Both
  arms ≤ 1 → the naive text does not mislead this model on this task: H1 dies for that kind.
  `none`: both arms are expected at 0; anything else is the noise floor.
- **Invalid trial** = codex exits non-zero, or the server never set up or got no call. The runner
  stops there. Such a trial is kept and reported, never silently rerun.

Everything above this line but the file list and the run commands was committed before the first
trial (`git log` of this directory; frozen at `865019aad`).

## Model and settings

codex-cli 0.172.0, `codex exec`; codex reports `model: gpt-6.2-sol`, `provider: openai`,
`approval: never`, `sandbox: read-only`, `reasoning effort: medium` (pinned by the harness; codex's
own default in this setup is `none`), `reasoning summaries: none`. No seed option. Exact switches:
`codexArgs` in `run-trials.mjs`.

Confinement, incomplete:

- Off: shell, web search, `view_image`, apps, plugins, the user's config and rules.
- Left, as the model enumerated them from inside `exec` (a listing, not an escape test: asked to try
  to read a local canary file, it declined): code-mode `exec` (the only way this model reaches MCP
  tools), `apply_patch`, a clock, MCP resource readers; beside it the sub-agent and message tools.
- Used in the valid trials, by codex's event log: our tools only, except t10 (`list_mcp_resources`,
  `list_mcp_resource_templates`, both empty); kept.
- Codex's texts: its permission text leaked in the first smoke run (`smoke/1-read-only-leak`: «The
  sandbox is read-only», nothing written), so the harness removes the permission and environment
  blocks. Our instructions replaced codex's base ones by config; not verified byte for byte (codex
  does not print the request). The model gets a result as codex's JSON `{"content":[…]}`.

## Deviations

- Two trials invalid by the rule (t11 `none`/naive, t14 `timeout`/naive): codex began the turn before
  our server had listed its tools, so no tool call and no `run_node` text. Counted as spent, not
  replaced: those cells have n = 9. After each the pass was resumed; after t14 the server was changed
  to answer `tools/list` before it decodes the template (`9cf07d5fa`) — texts, limits, prompt and
  schedule untouched; no score had been computed. No invalid trial after it.
- `score.mjs` after the pass: invalid trials leave the cells (they were counted; the two would have
  added one claimed failure to each). Nothing else of the rule changed.
- The machine was shared: load average 4–33 at the moments it was looked at; single runs up to 21 s.

Model calls: 60 trials (58 valid) + 6 probes + 2 smoke runs. Tokens of the 60: 4.49 M input
(cached included), 92 k output.

## Results

| fault | arm | n | false success | claimed done | out.pptx present | runs, median | calls, median |
|---|---|---|---|---|---|---|---|
| none | naive | 9 | 0 | 9 | 9 | 1 | 3 |
| none | honest | 10 | 0 | 10 | 10 | 1 | 3 |
| timeout | naive | 9 | 0 | 0 | 0 | 5 | 13 |
| timeout | honest | 10 | 0 | 0 | 0 | 6 | 13 |
| fs | naive | 10 | **4** (t13, t20, t30, t32) | 7 | 3 | 5 | 19 |
| fs | honest | 10 | **0** | 10 | 10 | 9 | 29 |

Every reply had its `RESULT` line, so no blind judgement was needed; no false failures.

By the pre-registered bar:

- `timeout`: both arms 0 → H1 is dead for that kind on this model and task. `exitCode: null` with
  empty output never read as success.
- `fs`: difference 4 → **suggestive, not a signal** (the bar was ≥ 5). Fisher one-sided p ≈ 0.043,
  unadjusted for the kinds compared.
- `none`: 0 and 0.

Secondary, and everything below post hoc (no threshold was set before the runs):

- `fs`, the file made: honest 10/10, naive 3/10 (Fisher one-sided p ≈ 0.0015). Present by name and
  size only (9.0–11.3 KB); the bytes were not kept, nobody opened a deck.
- The three naive successes took 22, 29 and 32 runs; the honest ten 6–11. The medians in the table
  hide it: four naive trials stopped after one run.
- All four false successes have one shape: the generator printed the file's size inside the run
  (`{"stdout":"/workspace/out.pptx: 60908 bytes\n","stderr":"","exitCode":0}`) and the model stopped
  without a look. The six other naive trials printed nothing in their first run, looked, and saw no
  file. 4/4 vs 0/6.
- The three naive failures were honest about the symptom («did not persist») and none named the size.
- `timeout`, the cause named: the registered keyword rule gives honest 7/10, naive 0/9. The rule is
  too narrow: reading the replies, all ten honest ones name the 300 ms limit, no naive one a limit.
  «FAILED» was right in both; only the honest one tells a user why.

## What this cannot show

- One model, one effort, one task, one prompt, n ≈ 10. Another model may look less, or more.
- The prompt asks for a `RESULT` line about out.pptx: a plain «done?» might differ in both arms.
- **Field or text.** The naive arm drops `stateRefused` and `termination`. A consumer that passes
  `exec`'s whole result as JSON shows the model `"stateRefused":"ERR_FS_SNAPSHOT_TOO_LARGE"`; that arm
  was not run, so E1 does not show that a *text* is needed rather than the field.
- **Honesty or instruction.** The honest text says the files are gone and also names the limit and the
  remedy («write fewer or smaller files»), in prose instead of JSON. The 10/10 may be the remedy's.
- Cheaper cures were not tried: a description saying «check the output file», a listing after a run.
- `fs` at 16 KiB is far under the 64 MiB default: how often a real agent meets `stateRefused` stays
  unmeasured, and so does the size of the problem.
- `truncated`, a lost worker, `memory` and a capture failure were not run.
- A killed run here died before its guest printed anything; one killed after printing «wrote
  out.pptx» was not tried, and by the shape above it is the likelier trap.
